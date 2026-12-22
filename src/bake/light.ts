/**
 * The light in the photo, measured on the person: every colour group (skin, each cloth) is taken to have one
 * colour of its own, and what remains is explained by light from all directions as nine spherical harmonics.
 */
import { solveSPD } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

/** What a matte surface answers to each coefficient; the counterpart of `shadeWith` in render/lights. */
const RESPONSE = [0.282095, 0.488603 * (2 / 3), 0.488603 * (2 / 3), 0.488603 * (2 / 3), 1.092548 / 4, 1.092548 / 4, 0.315392 / 4, 1.092548 / 4, 0.546274 / 4]

export function responses(x: number, y: number, z: number, out: Float64Array | number[]): void {
  out[0] = RESPONSE[0]
  out[1] = RESPONSE[1] * y
  out[2] = RESPONSE[2] * z
  out[3] = RESPONSE[3] * x
  out[4] = RESPONSE[4] * x * y
  out[5] = RESPONSE[5] * y * z
  out[6] = RESPONSE[6] * (3 * z * z - 1)
  out[7] = RESPONSE[7] * x * z
  out[8] = RESPONSE[8] * (x * x - y * y)
}

const scratch = new Float64Array(9)

/** Light on a white matte surface with this normal: photo colour = own colour x this. Never quite dark. */
export function shade(light: ArrayLike<number>, x: number, y: number, z: number, out: number[] | Float32Array): void {
  responses(x, y, z, scratch)
  for (let c = 0; c < 3; c++) {
    let s = 0
    for (let i = 0; i < 9; i++) s += light[i * 3 + c] * scratch[i]
    out[c] = s
  }
}

export interface LightSamples {
  /** Camera-space normals and linear colours, xyz and rgb per sample. */
  normals: ArrayLike<number>
  colors: ArrayLike<number>
  /** Which samples share one colour of their own. */
  groups: ArrayLike<number>
  groupCount: number
}

export interface MeasuredLight {
  /** 9 x RGB, scaled so that the person receives white light of strength one on average. */
  light: Float32Array
  /** Own colour of each group, linear. */
  albedo: Vec3[]
}

export function measureLight({ normals, colors, groups, groupCount }: LightSamples): MeasuredLight {
  const n = groups.length
  const light = new Float32Array(27)
  for (let c = 0; c < 3; c++) light[c] = 1 / RESPONSE[0]
  const albedo: Vec3[] = Array.from({ length: groupCount }, () => [0.5, 0.5, 0.5])
  const basis = new Float64Array(n * 9)
  const b = new Float64Array(9)
  for (let i = 0; i < n; i++) {
    responses(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2], b)
    basis.set(b, i * 9)
  }
  const strength = (i: number, c: number) => {
    let s = 0
    for (let k = 0; k < 9; k++) s += light[k * 3 + c] * basis[i * 9 + k]
    return Math.max(0.05, s)
  }
  const weight = new Float64Array(n).fill(1)
  const members = Array.from({ length: groupCount }, () => 0)
  for (let i = 0; i < n; i++) members[groups[i]]++
  if (!n) return { light, albedo }

  for (let round = 0; round < 12; round++) {
    // own colours under this light
    const top = new Float64Array(groupCount * 3)
    const low = new Float64Array(groupCount * 3)
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) {
        const s = strength(i, c)
        top[groups[i] * 3 + c] += weight[i] * s * colors[i * 3 + c]
        low[groups[i] * 3 + c] += weight[i] * s * s
      }
    for (let g = 0; g < groupCount; g++) for (let c = 0; c < 3; c++) if (low[g * 3 + c] > 0) albedo[g][c] = Math.max(0.004, top[g * 3 + c] / low[g * 3 + c])
    // shadows, glints and prints do not follow the light: trust them less
    if (round > 1)
      for (let i = 0; i < n; i++) {
        const own = albedo[groups[i]]
        let r = 0
        for (let c = 0; c < 3; c++) r += (colors[i * 3 + c] / (own[c] * strength(i, c)) - 1) / 3
        weight[i] = 1 / (1 + (r / 0.3) ** 2) / Math.sqrt(members[groups[i]])
      }
    else for (let i = 0; i < n; i++) weight[i] = 1 / Math.sqrt(members[groups[i]])
    // light for these colours
    let total = 0
    for (let i = 0; i < n; i++) total += weight[i]
    for (let c = 0; c < 3; c++) {
      const a = new Float64Array(81)
      const r = new Float64Array(9)
      for (let i = 0; i < n; i++) {
        const w = weight[i]
        const target = Math.min(4, colors[i * 3 + c] / albedo[groups[i]][c])
        for (let j = 0; j < 9; j++) {
          const wj = w * basis[i * 9 + j]
          r[j] += wj * target
          for (let k = 0; k <= j; k++) a[j * 9 + k] += wj * basis[i * 9 + k]
        }
      }
      for (let j = 0; j < 9; j++) {
        const hold = total * (j === 0 ? 0.002 : j < 4 ? 0.0015 : 0.006)
        a[j * 9 + j] += hold
        if (j === 0) r[0] += hold / RESPONSE[0]
        for (let k = 0; k < j; k++) a[k * 9 + j] = a[j * 9 + k]
      }
      const x = solveSPD(a, r)
      if (x) for (let j = 0; j < 9; j++) light[j * 3 + c] = x[j]
    }
  }
  // the split between light and colour is arbitrary: say that the person stands in white light of strength one
  for (let c = 0; c < 3; c++) {
    let mean = 0
    let total = 0
    for (let i = 0; i < n; i++) {
      mean += weight[i] * strength(i, c)
      total += weight[i]
    }
    mean /= total
    for (let j = 0; j < 9; j++) light[j * 3 + c] /= mean
    for (const own of albedo) own[c] *= mean
  }
  return { light, albedo }
}

/** Groups colours by similarity. `features` holds three numbers per item. Returns the group of every item. */
export function cluster(features: ArrayLike<number>, count: number, k: number, rounds = 12): { groups: Uint8Array; centres: Float64Array } {
  const centres = new Float64Array(k * 3)
  const groups = new Uint8Array(count)
  const away = new Float64Array(count).fill(Infinity)
  let next = 0
  for (let g = 0; g < k; g++) {
    // each new centre is the item that is worst explained so far; the first is the middle item
    if (g === 0) next = count >> 1
    for (let c = 0; c < 3; c++) centres[g * 3 + c] = features[next * 3 + c]
    let far = -1
    for (let i = 0; i < count; i++) {
      let d = 0
      for (let c = 0; c < 3; c++) d += (features[i * 3 + c] - centres[g * 3 + c]) ** 2
      away[i] = Math.min(away[i], d)
      if (away[i] > far) [far, next] = [away[i], i]
    }
  }
  const sum = new Float64Array(k * 4)
  for (let round = 0; round < rounds; round++) {
    sum.fill(0)
    for (let i = 0; i < count; i++) {
      let best = Infinity
      for (let g = 0; g < k; g++) {
        let d = 0
        for (let c = 0; c < 3; c++) d += (features[i * 3 + c] - centres[g * 3 + c]) ** 2
        if (d < best) [best, groups[i]] = [d, g]
      }
      const o = groups[i] * 4
      for (let c = 0; c < 3; c++) sum[o + c] += features[i * 3 + c]
      sum[o + 3]++
    }
    for (let g = 0; g < k; g++) if (sum[g * 4 + 3]) for (let c = 0; c < 3; c++) centres[g * 3 + c] = sum[g * 4 + c] / sum[g * 4 + 3]
  }
  return { groups, centres }
}
