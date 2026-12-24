/** handlight.ts name keys...: light of the photo on fingers and hands as stored in the skin maps: share of the smooth light (0 to 1 and more) and how far it is known, per bone */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { BONES } from '@/body/skeleton'
import { ofBytes } from '@/bake/shadows'
import { loadBody, S } from './lib'
const model = await loadBody(), [name, ...keys] = process.argv.slice(2)
const uv = new Map<number, number>(); model.quads.forEach((v: number, i: number) => { if (v < 13380 && !uv.has(v)) uv.set(v, model.uvQuads[i]) })
for (const key of keys) { const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any, { extra, normal, color } = scan.body, w = extra.width, rows: Record<string, number[][]> = {}
  for (const [v, t] of uv) { const bone = BONES[model.skinBones[v * 4]] ?? ''; if (!/^(hand|thumb|index|middle|ring|pinky)/.test(bone)) continue
    const o = (Math.min(w - 1, Math.floor((1 - model.uvs[t * 2 + 1]) * w)) * w + Math.min(w - 1, Math.floor(model.uvs[t * 2] * w))) * 4, l = ofBytes(extra.data[o + 2], extra.data[o + 3], normal.data[o + 3]); (rows[bone] ??= []).push([l.share, extra.data[o + 1] / 255, color.data[o]]) }
  console.log(key); for (const s of ['l', 'r']) console.log('  ', s, Object.entries(rows).filter(([b]) => b.endsWith(s)).map(([b, l]) => { const m = (i: number, f: number) => l.map((r) => r[i]).sort((a, c) => a - c)[Math.floor((l.length - 1) * f)]; return `${b.slice(0, -2).replace('0', '')} ${m(0, 0.1).toFixed(2)}/${m(0, 0.5).toFixed(2)} k${m(1, 0.5).toFixed(1)}` }).join('  ')) }
