import { describe, expect, it } from 'vitest'
import { balance, clothedDepth, depthOf, lightOn, redTint, type MeasuredLight } from '@/bake/light'
import { toByte } from '@/bake/texels'
import { labToLinear, linearToLab, plane, rgba } from '@/core/image'
import type { View } from '@/photo/types'

/** What `measureLight` says when skin of this lightness and clothes of these colours stand in white light that is `strong` times as bright as usual. */
const measured = (skin: number, cloths: [number, number, number][], strong = 1): MeasuredLight => ({
  light: Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 3.545 : 0)),
  albedo: [labToLinear(skin, 13, 17), ...cloths].map((c) => c.map((v) => v * strong) as [number, number, number]),
  exposure: 1,
})
const lightness = ({ albedo }: MeasuredLight) => linearToLab(...albedo[0])[0]

describe('how dark skin is', () => {
  it('follows from the clothes when they would be brighter than white', () => {
    // a pale pink top beside dark skin, whose redness speaks for lighter skin
    const seen = measured(41, [[0.78, 0.6, 0.57], [0.3, 0.35, 0.45]])
    expect(lightness(balance(seen, clothedDepth(seen, 52, [3000, 2000, 800])))).toBeCloseTo(42, 0)
  })

  it('stays what it is beside clothes that are possible', () => {
    const seen = measured(41, [[0.3, 0.05, 0.05], [0.2, 0.24, 0.3]])
    expect(clothedDepth(seen, 52, [3000, 2000, 800])).toBe(52)
  })

  it('does not change for a glint or a button', () => {
    const seen = measured(60, [[0.4, 0.4, 0.4], [2, 2, 2]])
    expect(clothedDepth(seen, 60, [3000, 5000, 50])).toBe(60)
    expect(clothedDepth(seen, 60, [3000, 5000, 150])).toBe(60)
  })

  it('is told by its redness when the photo is dark', () => {
    // light skin in the shade: a fifth of the usual light, but no redder
    const shaded = Array.from({ length: 60 }, () => labToLinear(70, 11, 15).map((v) => v / 5)).flat()
    const dark = linearToLab(...(shaded.slice(0, 3) as [number, number, number]))[0]
    expect(dark).toBeLessThan(35)
    expect(depthOf(shaded, dark)).toBeGreaterThan(55)
  })

  it('does not follow from the red shadows of a film look', () => {
    const size = 160
    const skin = labToLinear(38, 14, 18)
    const film = (color: number[], strong: number) => color.map((v, c) => v * strong * [1.5, 1, 0.95][c])
    /** The photo of a tanned person in the street: asphalt, a wall and some leaves. */
    const street = (wall: [number, number, number], strong: number, look = film) => {
      const image = rgba(size, size)
      for (let i = 0; i < size * size; i++) {
        const spot = ((i % size) >> 2) + (Math.floor(i / size) >> 2) * 40
        const own = spot % 21 ? [labToLinear(40, 0, 0), wall][spot % 2] : labToLinear(42, -14, 16)
        image.data.set([...look(own, strong).map(toByte), 255], i * 4)
      }
      return { image, size }
    }
    const seen = Array.from({ length: 60 }, () => film(skin, 1)).flat()
    const plain = Array.from({ length: 60 }, () => skin).flat()
    const tint = redTint(street(labToLinear(40, 2, 6), 1), seen)
    expect(tint).toBeGreaterThan(0.12)
    expect(tint).toBeLessThan(0.45)
    expect(depthOf(seen, 38, tint)).toBeGreaterThan(depthOf(seen, 38) + 4)
    // walls of red brick are no film look, and what is much brighter than the skin says nothing about it
    expect(redTint(street(labToLinear(40, 35, 30), 1, (c) => c), plain)).toBe(0)
    expect(redTint(street(labToLinear(40, 2, 6), 4), seen)).toBe(0)
  })
})

describe('the colour of skin', () => {
  const own = (depth: number, hues: [number, number, number]) => {
    const [l, a, b] = linearToLab(...balance(measured(depth, [[0.3, 0.3, 0.3]]), depth, hues).albedo[0])
    return { l, chroma: Math.hypot(a, b), hue: (Math.atan2(b, a) * 180) / Math.PI }
  }

  it('is never that of a salmon, however red the light is', () => {
    const fair = own(68, labToLinear(60, 34, 22))
    expect(fair.l).toBeCloseTo(68, 0)
    expect(fair.chroma).toBeLessThan(26)
    expect(fair.hue).toBeGreaterThan(51)
  })

  it('may be rich in brown skin and hardly moves when it is possible', () => {
    expect(own(48, labToLinear(48, 26, 32)).chroma).toBeGreaterThan(26)
    const tanned = own(60, labToLinear(60, 13, 19))
    expect(Math.abs(tanned.chroma - Math.hypot(13, 19))).toBeLessThan(1)
    expect(Math.abs(tanned.hue - (Math.atan2(19, 13) * 180) / Math.PI)).toBeLessThan(1)
  })

  it('is less orange than a warm film look makes it', () => {
    const orange = own(67, labToLinear(67, 17, 20))
    expect(orange.chroma).toBeLessThan(24)
    expect(orange.hue).toBeGreaterThan(53)
  })
})

describe('the light on a person', () => {
  /** Skin on the left and white cloth with grey folds on the right, on a rounded body in white light. */
  function person(): View {
    const size = 160
    const [image, matte] = [rgba(size, size), plane(size, size, 1)]
    const [skin, cloth, none] = [plane(size, size), plane(size, size), plane(size, size)]
    const normals = { width: size, height: size, data: new Float32Array(size * size * 3) }
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        const left = x < size / 2
        const [nx, ny] = [((x % (size / 2)) / size) * 2.4 - 0.6, 0.6 - (y / size) * 1.2]
        normals.data.set([nx, ny, Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny))], i * 3)
        // the bright half of the skin has lost most of its colour, as in every photo that is a little too bright
        const color = left ? (y < size / 2 ? labToLinear(78, 7, 9) : labToLinear(62, 15, 20)) : (y >> 3) % 3 ? labToLinear(92, 0, 0) : labToLinear(80, 0, -1)
        image.data.set([...color.map(toByte), 255], i * 4)
        ;(left ? skin : cloth).data[i] = 1
      }
    return { crop: { cx: 80, cy: 80, half: 80 }, size, image, matte, normals, classes: { background: none, hair: none, other: none, faceSkin: none, bodySkin: skin, clothes: cloth } }
  }

  it('leaves white cloth white, whatever hue the skin has', () => {
    const view = person()
    const { light, onSkin, albedo } = lightOn(view, view.matte)
    const [skin, ...cloths] = albedo.map((c) => linearToLab(...c))
    const white = cloths.sort((a, b) => b[0] - a[0])[0]
    expect(Math.hypot(white[1], white[2])).toBeLessThan(4)
    // the skin has the hue of its middle tones, and the light that belongs to it is as strong and cooler
    expect(Math.hypot(skin[1], skin[2])).toBeGreaterThan(21)
    expect(onSkin[2] / onSkin[0]).toBeGreaterThan(1.1 * (light[2] / light[0]))
    expect(onSkin[1] / light[1]).toBeGreaterThan(0.85)
    expect(onSkin[1] / light[1]).toBeLessThan(1.18)
  })

  it('takes the word of the person for how light their skin is', () => {
    const view = person()
    const guessed = lightOn(view, view.matte)
    for (const said of [42, 56, 69]) {
      const { light, onSkin, albedo } = lightOn(view, view.matte, said)
      expect(linearToLab(...albedo[0])[0]).toBeCloseTo(said, 0)
      // the photo stays as it is: darker skin stands in stronger light
      for (let c = 0; c < 3; c++) expect(albedo[0][c] * onSkin[c]).toBeCloseTo(guessed.albedo[0][c] * guessed.onSkin[c], 2)
      // and white cotton never gets whiter than white
      expect(Math.max(...albedo.slice(1).flat())).toBeLessThan(0.86)
      albedo.slice(1).forEach((own, g) => own.forEach((v, c) => expect((v * light[c]) / (guessed.albedo[g + 1][c] * guessed.light[c])).toBeCloseTo(1, 3)))
    }
  })
})
