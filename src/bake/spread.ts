/**
 * Carries what the photo's light did to the visible cloth on to the places that the photo does not show. It spreads over
 * the surface itself, so that a sleeve and the trunk agree where they meet, and dies away to the usual light further on.
 */
import { edgesOfShell } from '@/fit/shell'
import type { Shown } from './asShown'
import type { ClothesBake } from './clothes'
import { blur, type Look } from './look'
import { cellAt } from './unroll'

/** Radius in cells over which the light around a point of the mesh is averaged. */
const AROUND = 2
/** Pull towards the usual light against that of the neighbours: it takes about ten edges of the mesh to get there. */
const FADE = 0.012
const ROUNDS = 160
/** Cloth that differs more than this from what a garment usually looks like has light of its own: scarves, prints. */
const ODD = 14

/** 1 for the seen cells in the usual colour of the garment, whose light tells about the cloth beside them. Mixtures with hair or skin do not. */
export function plainCells({ lab, known, label, mixed }: Pick<Look, 'lab' | 'known' | 'label' | 'mixed'>, garment: number, usual: number[]): Float32Array {
  return Float32Array.from(known, (k, i) => (k && !mixed[i] && label[i] === garment && Math.hypot(0.6 * (lab[i * 3] - usual[0]), lab[i * 3 + 1] - usual[1], lab[i * 3 + 2] - usual[2]) < ODD ? 1 : 0))
}

/** Middle colour (Lab) of what the photo shows of a garment. */
export function usualLab(looks: Pick<Look, 'lab' | 'known' | 'label'>[], garment: number): number[] {
  return [0, 1, 2].map((k) => {
    const list: number[] = []
    for (const { lab, known, label } of looks) for (let i = 0; i < known.length; i += 3) if (known[i] && label[i] === garment) list.push(lab[i * 3 + k])
    return Float64Array.from(list).sort()[list.length >> 1] ?? 0
  })
}

/** Settles values on a mesh between those that are given, with `weight` from 0 (free) to 1 (sure). Three per vertex, changed in place. */
export function relax(values: Float32Array, given: Float32Array, weight: Float32Array, { start, list }: { start: ArrayLike<number>; list: ArrayLike<number> }, usual: ArrayLike<number>): void {
  for (let round = 0; round < ROUNDS; round++)
    for (let n = 0; n < weight.length; n++) {
      // there and back, so that values travel both ways
      const v = round % 2 ? weight.length - 1 - n : n
      const count = start[v + 1] - start[v]
      if (!count) continue
      const hold = 4 * weight[v]
      for (let k = 0; k < 3; k++) {
        let sum = 0
        for (let e = start[v]; e < start[v + 1]; e++) sum += values[list[e] * 3 + k]
        values[v * 3 + k] = (sum / count + hold * given[v * 3 + k] + FADE * usual[k]) / (1 + hold + FADE)
      }
    }
}

/** For every roll the light (in logs, three per cell) that belongs to the cells which the photo does not show. */
export function spreadLight({ shell, unrolled, looks, body }: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks' | 'body'>, garment: number, usual: ArrayLike<number>, shown: (Shown | null)[]): Float32Array[] {
  const { triangles: T, partOf } = shell
  const middle = usualLab(looks, garment)
  const maps = looks.map((look, part) => {
    const { roll: { columns: W, rows: H }, known } = look
    const light = shown[part]
    if (!light || known.length < 2) return null
    const mask = plainCells(look, garment, middle).map((m, i) => (light.sure[i] ? m : 0))
    if (!mask.includes(1)) return null
    return { amount: blur(mask, W, H, AROUND), sums: [0, 1, 2].map((k) => blur(mask.map((m, i) => m * light.light[i * 3 + k]), W, H, AROUND)) }
  })
  const given = new Float32Array(shell.count * 3)
  const weight = new Float32Array(shell.count)
  const met = new Uint16Array(shell.count)
  for (let t = 0; t < partOf.length; t++)
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]
      const map = maps[partOf[t]]
      if (!map) continue
      const i = cellAt(looks[partOf[t]].roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      met[v]++
      weight[v] += map.amount[i]
      for (let c = 0; c < 3; c++) given[v * 3 + c] += map.sums[c][i]
    }
  const values = new Float32Array(shell.count * 3)
  for (let v = 0; v < shell.count; v++) {
    for (let c = 0; c < 3; c++) values[v * 3 + c] = weight[v] > 1e-3 ? (given[v * 3 + c] /= weight[v]) : usual[c]
    weight[v] = weight[v] > 1e-3 ? weight[v] / met[v] : 0
  }
  relax(values, given, weight, edgesOfShell(shell, body), usual)
  return looks.map(({ roll: { triangle, b1, b2 } }) => {
    const out = new Float32Array(triangle.length * 3)
    for (let i = 0; i < triangle.length; i++) {
      const t = triangle[i]
      if (t < 0) continue
      for (let c = 0; c < 3; c++) out[i * 3 + c] = (1 - b1[i] - b2[i]) * values[T[t * 3] * 3 + c] + b1[i] * values[T[t * 3 + 1] * 3 + c] + b2[i] * values[T[t * 3 + 2] * 3 + c]
    }
    return out
  })
}
