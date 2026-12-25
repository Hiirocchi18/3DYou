/**
 * The light in the photo, measured on the person: every colour group (skin, each cloth) is taken to have one
 * colour of its own, and what remains is explained by light from all directions as nine spherical harmonics.
 */
import { byteToLinear, labToLinear, linearToLab, luminance, type Plane } from '@/core/image'
import { clamp, lerp, smoothstep, solveSPD } from '@/core/linalg'
import { qInv, rotate, type Quat, type Vec3 } from '@/core/vec'
import type { View } from '@/photo/types'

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

/** The same light described in another frame. `turn` takes directions from the frame of `light` to the new one. */
export function turnLight(light: ArrayLike<number>, turn: Quat): Float32Array {
  const back = qInv(turn)
  const a = new Float64Array(81)
  const sums = [0, 1, 2].map(() => new Float64Array(9))
  const b = new Float64Array(9)
  const lit = [0, 0, 0]
  const count = 90
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * i + 1) / count
    const r = Math.sqrt(1 - y * y)
    const to: Vec3 = [r * Math.cos(i * 2.39996), y, r * Math.sin(i * 2.39996)]
    const from = rotate(back, to)
    shade(light, from[0], from[1], from[2], lit)
    responses(to[0], to[1], to[2], b)
    for (let j = 0; j < 9; j++) {
      for (let c = 0; c < 3; c++) sums[c][j] += b[j] * lit[c]
      for (let k = 0; k < 9; k++) a[j * 9 + k] += b[j] * b[k]
    }
  }
  const out = new Float32Array(27)
  sums.forEach((r, c) => {
    // a rotation never mixes bands, so nine numbers always suffice and the fit is exact
    const x = solveSPD(a.slice(), r)
    if (x) for (let j = 0; j < 9; j++) out[j * 3 + c] = x[j]
  })
  return out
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
  /** 9 x RGB. Strength and hue are what makes the skin of the person have a colour that skin can have. */
  light: Float32Array
  /** Own colour of each group, linear. */
  albedo: Vec3[]
  /** How much stronger this light is than one that would show the person as bright as they are. */
  exposure: number
}

/** The least light that is taken away from a colour. Darker places would show more of the noise in the photo than of their colour. */
export const least = (light: ArrayLike<number>) => 0.3 * RESPONSE[0] * luminance(light[0], light[1], light[2])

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
  if (!n) return { light, albedo, exposure: 1 }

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
  // the split between light and colour is arbitrary: say first that the person stands in white light of strength one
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
  return { light, albedo, exposure: 1 }
}

/** Skin in daylight, without its gloss: range of its lightness in Lab. */
const DEPTH = [27, 76]
/**
 * Range of its hue in degrees, and of its chroma, at some depths. Light skin is less colourful than brown skin and seldom as
 * reddish, and the darkest has little colour again. The red wall beside a person must not turn them into a salmon.
 */
const RANGE = [
  { depth: 28, hue: [47, 63], chroma: [12, 22] },
  { depth: 36, hue: [47, 63], chroma: [13, 27] },
  { depth: 46, hue: [47, 63], chroma: [14, 30] },
  { depth: 56, hue: [49, 63], chroma: [14, 30] },
  { depth: 66, hue: [52, 64], chroma: [14, 25.5] },
  { depth: 74, hue: [53, 65], chroma: [14, 23] },
]
const rangeAt = (l: number) => {
  let k = 1
  while (k < RANGE.length - 1 && l > RANGE[k].depth) k++
  const [a, b] = [RANGE[k - 1], RANGE[k]]
  const t = clamp((l - a.depth) / (b.depth - a.depth), 0, 1)
  return { hue: a.hue.map((v, i) => lerp(v, b.hue[i], t)), chroma: a.chroma.map((v, i) => lerp(v, b.chroma[i], t)) }
}
/**
 * Lightness of skin by how much more red than green it shows, as the log of their ratio. Melanin takes away green sooner
 * than red, and other than the brightness this does not change with the exposure of a photo: a dark face in the sun and a
 * light one in the shade can be equally bright. Measured on photos of people of all tones.
 */
const BY_REDNESS = [
  [0.2, 73],
  [0.45, 69],
  [0.6, 66],
  [0.8, 60],
  [1, 56],
  [1.15, 46],
  [1.3, 37],
  [1.5, 32],
]
/** How much this counts against the brightness in the photo. */
const REDNESS = 0.75
/** Things count as equally bright up to this factor, so many of them have to be there, and this share of them is the least red. */
const ALIKE = 1.5
const PLENTY = 200
const LEAST_RED = 0.08

/** How much more red than green a colour shows, as the log of their ratio. */
const rednessOf = (r: number, g: number) => Math.log((r + 0.003) / (g + 0.003))
const middleOf = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]

/**
 * The look of a film: many filters and evening light turn everything dark in a photo red, and with it the skin. When even the
 * least red things that are as bright as the skin are red, so much of it is not the skin's own. A brown wall alone does not do that.
 */
export function redTint({ image, size }: Pick<View, 'image' | 'size'>, skin: ArrayLike<number>): number {
  const levels = Array.from({ length: skin.length / 3 }, (_, i) => luminance(skin[i * 3], skin[i * 3 + 1], skin[i * 3 + 2]))
  if (!levels.length) return 0
  const level = middleOf(levels)
  const reds: number[] = []
  for (let y = 0; y < size; y += 4)
    for (let x = 0; x < size; x += 4) {
      const i = (y * size + x) * 4
      if (!image.data[i + 3]) continue
      const [r, g, b] = [0, 1, 2].map((c) => byteToLinear(image.data[i + c]))
      const own = luminance(r, g, b)
      if (own < level * ALIKE && own > level / ALIKE) reds.push(rednessOf(r, g))
    }
  if (reds.length < PLENTY) return 0
  return Math.max(0, reds.sort((a, b) => a - b)[Math.floor(LEAST_RED * reds.length)])
}

/**
 * Lightness of the skin whose colours a photo shows. `usual` is what it would be if the photo were exposed for this person,
 * and `tint` the redness that everything in the photo has.
 */
export function depthOf(colors: ArrayLike<number>, usual: number, tint = 0): number {
  const skin = Array.from({ length: colors.length / 3 }, (_, i) => [colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]] as Vec3).sort((a, b) => luminance(...a) - luminance(...b))
  // neither shadows nor highlights
  const plain = skin.slice(Math.floor(skin.length * 0.35), Math.ceil(skin.length * 0.85))
  if (!plain.length) return usual
  const red = middleOf(plain.map(([r, g]) => rednessOf(r, g))) - tint
  const [r, g, b] = plain[plain.length >> 1]
  const [, x, y] = linearToLab(r, g, b)
  let k = 1
  while (k < BY_REDNESS.length - 1 && red > BY_REDNESS[k][0]) k++
  const [[x0, l0], [x1, l1]] = [BY_REDNESS[k - 1], BY_REDNESS[k]]
  const depth = l0 + (l1 - l0) * clamp((red - x0) / (x1 - x0), 0, 1)
  // a photo without colours says nothing about it
  return usual + (depth - usual) * REDNESS * smoothstep(3, 9, Math.hypot(x, y))
}

/** Brightness at which photos show colours as they are, and the share of the skin that has to have it. */
const TRUE = [0.08, 0.4]
const ENOUGH = 0.15

/** The hue of skin. The bright end of a photo takes the colour away, as if a tanned person in the sun were pale, so its middle tones tell. */
export function hueOfSkin(colors: ArrayLike<number>): Vec3 | null {
  const count = colors.length / 3
  const ratios: [number, number][] = []
  for (let i = 0; i < count; i++) {
    const [r, g, b] = [colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]]
    const level = luminance(r, g, b)
    if (level > TRUE[0] && level < TRUE[1]) ratios.push([Math.log((r + 0.003) / (g + 0.003)), Math.log((b + 0.003) / (g + 0.003))])
  }
  if (ratios.length < Math.max(SKIN_AT_LEAST, ENOUGH * count)) return null
  const middle = (k: 0 | 1) => ratios.map((r) => r[k]).sort((a, b) => a - b)[ratios.length >> 1]
  return [Math.exp(middle(0)), 1, Math.exp(middle(1))]
}

/**
 * A photo cannot tell a green wall behind the lens from green skin, but skin has only few colours. The own colours are
 * moved so far that the skin gets one of these, and the light takes the rest. What both make together stays the same.
 */
export function balance({ light, albedo, exposure }: MeasuredLight, depth = linearToLab(...albedo[0])[0], hues: Vec3 = albedo[0]): MeasuredLight {
  const l = clamp(depth, DEPTH[0], DEPTH[1])
  // the same ratios of red, green and blue are less colourful in a dark colour
  const level = luminance(...labToLinear(l, 0, 0)) / luminance(...hues)
  const [, a, b] = linearToLab(hues[0] * level, hues[1] * level, hues[2] * level)
  const chroma = Math.hypot(a, b)
  // grey skin comes from a photo without colours and gets the middle hue
  const range = rangeAt(l)
  const middle = (range.hue[0] + range.hue[1]) / 2
  const off = ((((Math.atan2(b, a) * 180) / Math.PI - middle + 540) % 360) - 180) * Math.min(1, chroma / 4)
  const hue = ((middle + clamp(off, range.hue[0] - middle, range.hue[1] - middle)) * Math.PI) / 180
  const vivid = clamp(chroma, range.chroma[0], range.chroma[1])
  const skin = labToLinear(l, vivid * Math.cos(hue), vivid * Math.sin(hue))
  const gain = skin.map((v, c) => Math.max(0.002, v) / albedo[0][c])
  return { light: light.map((v, i) => v / gain[i % 3]), albedo: albedo.map((own) => own.map((v, c) => v * gain[c]) as Vec3), exposure: (exposure * luminance(...albedo[0])) / luminance(...skin) }
}

/** Number of cloth colours that are told apart, and how much their lightness counts. */
const CLOTHS = 5
const LIGHTNESS = 0.18
/** So many samples of skin are needed to judge the colour of the light by them. */
const SKIN_AT_LEAST = 40
/** From here on, white is burnt out. */
const BURNT = 0.88
/** White cotton reflects this much in any channel, and no cloth more. That much cloth has to show it: samples, and their share of all cloth. */
const WHITEST = 0.82
const PIECE = [60, 0.04]

/** White cloth that is burnt out was so much brighter than the photo can show, on average. */
const BEYOND = 0.35

/**
 * Clothes tell how strong the light is: if white paper would be darker than a pale top, the light is stronger than was thought, and
 * the skin darker. Without this, redness alone made dark skin lighter than it is. `sizes` are the samples of each group, `burnt` the
 * share of them that is burnt out.
 */
export function clothedDepth(measured: MeasuredLight, depth: number, sizes: ArrayLike<number>, burnt: ArrayLike<number> = []): number {
  let all = 0
  for (let g = 1; g < measured.albedo.length; g++) all += sizes[g]
  for (let round = 0; round < 3; round++) {
    const { albedo } = balance(measured, depth)
    const brightest = albedo.reduce((most, own, g) => (g && sizes[g] >= Math.max(PIECE[0], PIECE[1] * all) ? Math.max(most, Math.max(...own) * (1 + BEYOND * (burnt[g] ?? 0))) : most), 0)
    if (brightest <= WHITEST * 1.005) break
    depth = linearToLab(...(albedo[0].map((v) => (v * WHITEST) / brightest) as Vec3))[0]
  }
  return depth
}

/** Light on a person as measured, and what is needed for their skin. */
export interface PersonLight extends MeasuredLight {
  /**
   * The light by which the skin gets its own colour. Bright skin loses colour in a photo, so its hue comes from its middle tones,
   * and the light that is left then has the opposite tint. Nothing but skin stands in that one: white cloth would turn yellow in it.
   */
  onSkin: Float32Array
}

/** Light on a person: skin is one group, the clothes are split by colour. The first own colour is that of the skin. */
export function lightOn(view: View, mask: Plane): PersonLight {
  const { size, normals: map, classes, image } = view
  const normals: number[] = []
  const colors: number[] = []
  const groups: number[] = []
  const features: number[] = []
  const cloths: number[] = []
  for (let y = 0; y < size; y += 4)
    for (let x = 0; x < size; x += 4) {
      const i = y * size + x
      if (mask.data[i] < 0.95 || map.data[i * 3 + 2] < 0.15) continue
      const skin = classes.bodySkin.data[i] + classes.faceSkin.data[i]
      const cloth = classes.clothes.data[i]
      if (skin < 0.85 && cloth < 0.85) continue
      const rgb = [0, 1, 2].map((c) => byteToLinear(image.data[i * 4 + c]))
      if (skin <= cloth) {
        // the lit and the shaded side of one cloth differ in brightness, not in hue
        const sum = rgb[0] + rgb[1] + rgb[2] + 0.02
        features.push(linearToLab(rgb[0], rgb[1], rgb[2])[0] * LIGHTNESS, (rgb[0] / sum) * 120, (rgb[2] / sum) * 120)
        cloths.push(groups.length)
      }
      normals.push(map.data[i * 3], map.data[i * 3 + 1], map.data[i * 3 + 2])
      colors.push(...rgb)
      groups.push(0)
    }
  const found = cluster(features, cloths.length, CLOTHS)
  cloths.forEach((i, k) => (groups[i] = 1 + found.groups[k]))
  const measured = measureLight({ normals, colors, groups, groupCount: CLOTHS + 1 })
  if (groups.length - cloths.length < SKIN_AT_LEAST) return { ...measured, onSkin: measured.light }
  const skin = groups.flatMap((g, i) => (g ? [] : colors.slice(i * 3, i * 3 + 3)))
  const sizes = new Uint32Array(CLOTHS + 1)
  const burnt = new Float64Array(CLOTHS + 1)
  groups.forEach((g, i) => {
    sizes[g]++
    if (Math.min(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]) > BURNT) burnt[g]++
  })
  const depth = clothedDepth(measured, depthOf(skin, linearToLab(...measured.albedo[0])[0], redTint(view, skin)), sizes, burnt.map((n, g) => n / Math.max(1, sizes[g])))
  const all = balance(measured, depth)
  const own = balance(measured, depth, hueOfSkin(skin) ?? measured.albedo[0])
  return { ...all, albedo: [own.albedo[0], ...all.albedo.slice(1)], onSkin: own.light }
}

/** Groups colours by similarity. `features` holds three numbers per item. Returns the group of every item. */
export function cluster(features: ArrayLike<number>, count: number, k: number, rounds = 12): { groups: Uint8Array; centres: Float64Array } {
  const centres = new Float64Array(k * 3)
  const groups = new Uint8Array(count)
  const away = new Float64Array(count).fill(Infinity)
  if (!count) return { groups, centres }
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
