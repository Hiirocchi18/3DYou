import { describe, expect, it } from 'vitest'
import { against, settleLight } from '@/bake/settle'
import { channelsOf, hueByte, ofBytes, shareByte } from '@/bake/shadows'
import { linear, toByte } from '@/bake/texels'
import { luminance, rgba } from '@/core/image'

const LIGHT = [2.2, 2, 1.7]

/** Draws texels as the skin material does in the light of the photo. */
function drawn(color: Uint8ClampedArray, extra: Uint8ClampedArray, relief: Uint8ClampedArray, lit: ArrayLike<number>, i: number): number[] {
  const cast = channelsOf(ofBytes(extra[i * 4 + 2], extra[i * 4 + 3], relief[i * 4 + 3]))
  const level = luminance(LIGHT[0], LIGHT[1], LIGHT[2])
  const sum = luminance(...cast)
  return [0, 1, 2].map((k) => Math.min(1, linear[color[i * 4 + k]] * lit[i * 3 + k] * cast[k] + ((cast[k] / sum) * LIGHT[k] * (extra[i * 4] / 255) ** 2) / level))
}

function texels(rows: { photo: number[]; own: number[]; shine?: number; lit?: number[]; trust?: number }[]) {
  const n = rows.length
  const [color, extra, relief] = [rgba(n, 1), rgba(n, 1), rgba(n, 1)]
  const shown = { color: new Uint8Array(n * 3), lit: new Float32Array(n * 3), trust: new Uint8Array(n) }
  rows.forEach(({ photo, own, shine = 0, lit = [1.1, 1, 0.9], trust = 255 }, i) => {
    for (let k = 0; k < 3; k++) {
      shown.color[i * 3 + k] = toByte(photo[k])
      shown.lit[i * 3 + k] = lit[k]
      color.data[i * 4 + k] = toByte(own[k])
    }
    shown.trust[i] = trust
    extra.data[i * 4] = Math.round(255 * Math.sqrt(shine))
    extra.data[i * 4 + 2] = shareByte(1)
    extra.data[i * 4 + 3] = hueByte(0)
    relief.data[i * 4 + 3] = hueByte(0)
  })
  settleLight(color, extra, relief, shown, LIGHT)
  return { color, extra, relief, shown }
}

describe('the light of the photo on every texel', () => {
  it('gives the photo again, whatever the own colour, the shade and the highlight are', () => {
    const rows: { photo: number[]; own: number[]; shine: number }[] = []
    for (const own of [[0.37, 0.14, 0.08], [0.6, 0.4, 0.32], [0.1, 0.05, 0.035]])
      for (const photo of [[0.3, 0.11, 0.06], [0.95, 0.72, 0.6], [0.06, 0.02, 0.012], [0.7, 0.35, 0.2], [0.5, 0.33, 0.25]])
        for (const shine of [0, 0.02, 0.2, 0.8]) rows.push({ photo, own, shine })
    const { color, extra, relief, shown } = texels(rows)
    rows.forEach(({ photo, own }, i) => {
      // the maps can hold light that is four times as strong as usual, and no more
      if (luminance(photo[0], photo[1], photo[2]) > 3 * luminance(own[0], own[1], own[2])) return
      const out = drawn(color.data, extra.data, relief.data, shown.lit, i)
      for (let k = 0; k < 3; k++) expect(Math.abs(Math.sqrt(out[k]) - Math.sqrt(linear[shown.color[i * 3 + k]])), JSON.stringify(rows[i])).toBeLessThan(0.02)
    })
  })

  it('stays as it is where that is right, and where there is no skin', () => {
    const own = [0.4, 0.2, 0.12]
    const right = own.map((v, k) => v * [1.1, 1, 0.9][k])
    const { extra, relief } = texels([{ photo: right, own }, { photo: [0.01, 0.01, 0.01], own, trust: 0 }])
    for (const i of [0, 1]) expect([extra.data[i * 4 + 2], extra.data[i * 4 + 3], relief.data[i * 4 + 3]]).toEqual([shareByte(1), hueByte(0), hueByte(0)])
  })

  it('lets a channel that is burnt out be brighter still', () => {
    const { extra, relief } = texels([{ photo: [1, 0.55, 0.3], own: [0.8, 0.4, 0.25], lit: [1.5, 1.375, 1.2] }])
    const { warm, rosy } = ofBytes(extra.data[2], extra.data[3], relief.data[3])
    expect(Math.abs(warm)).toBeLessThan(0.05)
    expect(Math.abs(rosy)).toBeLessThan(0.05)
  })

  it('is the same light when it is described against another one', () => {
    const [from, to] = [[2, 2.4, 2.9], [2.2, 2.2, 2.1]]
    const shadow = Uint8Array.from([shareByte(0.6), hueByte(0.12), hueByte(-0.05), shareByte(1.7), hueByte(-0.1), hueByte(0.04)])
    const lit = Float32Array.from([1.6, 1.9, 2.3, 0.8, 0.96, 1.16])
    const seen = () => [0, 1].flatMap((i) => channelsOf(ofBytes(shadow[i * 3], shadow[i * 3 + 1], shadow[i * 3 + 2])).map((v, k) => v * lit[i * 3 + k]))
    const before = lit.slice()
    const others = [0, 1].flatMap((i) => channelsOf(ofBytes(shadow[i * 3], shadow[i * 3 + 1], shadow[i * 3 + 2])).map((v, k) => v * lit[i * 3 + k]))
    against(shadow, lit, from, to)
    // the smooth light is the other one now, and what is left of the photo's light has changed so much that the sum is as before
    lit.forEach((v, i) => expect(v / before[i]).toBeCloseTo(to[i % 3] / from[i % 3], 4))
    seen().forEach((v, i) => expect(Math.abs(Math.log(v / others[i]))).toBeLessThan(0.03))
  })
})
