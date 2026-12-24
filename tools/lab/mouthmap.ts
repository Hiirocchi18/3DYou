/** what lies in the lower right corner of the skin's map: mouth against fingers, in rows of v */
import { BONES } from '@/body/skeleton'
import { loadBody } from './lib'
const model = await loadBody(), rows: Record<string, number[]> = {}
model.quads.forEach((v: number, i: number) => { if (v >= 13380) return; const t = model.uvQuads[i], [u, w] = [model.uvs[t * 2], model.uvs[t * 2 + 1]]; if (!(u > 0.7 && w < 0.16)) return; const b = /head|neck/.test(BONES[model.skinBones[v * 4]] ?? '') ? 'mouth' : 'other'; const k = `${(Math.floor(w * 100) / 100).toFixed(2)} ${b}`; const f = (rows[k] ??= [1, 0, 0]); f[0] = Math.min(f[0], u); f[1] = Math.max(f[1], u); f[2]++ })
for (const k of Object.keys(rows).sort()) console.log(k.padEnd(12), rows[k][0].toFixed(3), rows[k][1].toFixed(3), rows[k][2])
