import { describe, expect, it } from 'vitest'
import { luminance } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import { brownBelow } from '@/scan/colours'
import { irisHue, lightEyes, unmixEye, WHITE, whiteOf, type EyePlace } from '@/scan/unmix'

const PARTS: Record<'white' | 'iris' | 'pupil' | 'skin' | 'lashes', Vec3> = { white: [0.3, 0.27, 0.25], iris: [0.03, 0.06, 0.08], pupil: [0.004, 0.004, 0.004], skin: [0.45, 0.25, 0.17], lashes: [0.03, 0.02, 0.014] }

interface Look {
  /** A reflection: place and radius in radii of the iris, and its colour. */
  lamp?: { at: [number, number]; radius: number; colour: Vec3 }
  pupil?: number
  iris?: Vec3
}

/**
 * An eye as a camera would see it: drawn finely and averaged with a soft window. The lids shade it by a simpler rule
 * than the one that the measurement expects.
 */
function photograph(radius: number, blur: number, { lamp, pupil = 0.36, iris = PARTS.iris }: Look = {}) {
  const [cx, cy] = [40.3, 30.6]
  const edge = (x: number) => 0.95 * radius * Math.sqrt(Math.max(0, 1 - ((x - cx) / (2.3 * radius)) ** 2))
  const opening = Array.from({ length: 24 }, (_, i): [number, number] => {
    const a = (i / 24) * Math.PI * 2
    return [cx + Math.cos(a) * 2.3 * radius, cy + Math.sin(a) * 0.95 * radius]
  })
  const sharp = (x: number, y: number): Vec3 => {
    const millimetres = 5.9 / radius
    const below = (y - cy + edge(x)) * millimetres
    const over = (cy + edge(x) - y) * millimetres
    if (Math.abs(x - cx) < 2.3 * radius && below > -1 && below < 0.4) return PARTS.lashes
    if (below < 0 || over < 0) return PARTS.skin
    const d = Math.hypot(x - cx, y - cy) / radius
    const light = (1 - 0.85 * Math.exp(-below / 1.7)) * (1 - 0.35 * Math.exp(-over / 0.6))
    const shine = lamp && Math.hypot((x - cx) / radius - lamp.at[0], (y - cy) / radius - lamp.at[1]) < lamp.radius ? lamp.colour : [0, 0, 0]
    return (d < pupil ? PARTS.pupil : d < 1 ? iris : PARTS.white).map((v, c) => v * light + shine[c]) as Vec3
  }
  const cache = new Map<string, Vec3>()
  const colour = (x: number, y: number): Vec3 => {
    const key = `${Math.floor(x)} ${Math.floor(y)}`
    let sum = cache.get(key)
    if (sum) return sum
    sum = [0, 0, 0]
    let all = 0
    for (let j = -12; j <= 12; j++)
      for (let i = -12; i <= 12; i++) {
        const [dx, dy] = [i / 4, j / 4]
        const w = Math.exp(-0.5 * ((dx * dx + dy * dy) / blur ** 2))
        const rgb = sharp(Math.floor(x) + 0.5 + dx, Math.floor(y) + 0.5 + dy)
        for (let c = 0; c < 3; c++) sum[c] += w * rgb[c]
        all += w
      }
    sum = sum.map((v) => v / all) as Vec3
    cache.set(key, sum)
    return sum
  }
  return { colour, place: { opening, iris: [cx, cy] as [number, number], radius } }
}

type Colours = { white: Vec3; iris: Vec3; pupil: Vec3 }

/** The parts of a single eye that decides on its own whether it is a dark one. */
function read(colour: (x: number, y: number) => Vec3, place: EyePlace, usual: Colours) {
  const { settle, ...parts } = unmixEye(colour, place, usual)
  return { ...parts, ...settle(1 - lightEyes(parts.iris, parts.white)) }
}

describe('small eyes', () => {
  const usual = { white: [0.28, 0.26, 0.24] as Vec3, iris: [0.05, 0.024, 0.01] as Vec3, pupil: [0.004, 0.004, 0.004] as Vec3 }
  for (const [radius, blur] of [[3.5, 0.8], [6, 1], [18, 1.2]])
    it(`tell the colour of an iris of ${radius} pixels`, () => {
      const { colour, place } = photograph(radius, blur)
      const { white, iris, lashes, above, glint } = read(colour, place, usual)
      // a blue iris in a frame of skin looks brown in single pixels
      expect(iris[2]).toBeGreaterThan(iris[0] * 1.5)
      expect(luminance(...iris) / luminance(...PARTS.iris)).toBeGreaterThan(0.7)
      expect(luminance(...iris) / luminance(...PARTS.iris)).toBeLessThan(1.4)
      expect(luminance(...white) / luminance(...PARTS.white)).toBeGreaterThan(0.75)
      expect(luminance(...white) / luminance(...PARTS.white)).toBeLessThan(1.3)
      expect(luminance(...lashes) / luminance(...above)).toBeLessThan(0.35)
      // nothing shines on this one
      expect(glint).toBeNull()
    })

  for (const radius of [5, 14])
    it(`show where a lamp shines on an iris of ${radius} pixels`, () => {
      const { colour, place } = photograph(radius, 0.9, { lamp: { at: [0.35, 0.2], radius: 0.2, colour: [1.4, 1.4, 1.4] } })
      const { iris, glint } = read(colour, place, usual)
      expect(glint!.at[0]).toBeCloseTo(0.35, 0)
      expect(Math.hypot(glint!.at[0] - 0.35, glint!.at[1] - 0.2)).toBeLessThan(0.15)
      const power = 1.4 * Math.PI * (0.2 * radius) ** 2
      expect(luminance(...glint!.power) / power).toBeGreaterThan(0.6)
      expect(luminance(...glint!.power) / power).toBeLessThan(1.3)
      // and it does not count as the colour of the iris
      expect(luminance(...iris) / luminance(...PARTS.iris)).toBeLessThan(1.8)
    })

  for (const [radius, at] of [[4.2, [0, 0]], [5, [-0.2, -0.3]], [9, [0.15, -0.2]]] as [number, [number, number]][])
    it(`do not take the sky in a brown eye of ${radius} pixels for blue`, () => {
      const brown: Vec3 = [0.045, 0.02, 0.009]
      const { colour, place } = photograph(radius, 0.8, { iris: brown, pupil: 0.3, lamp: { at, radius: 0.4, colour: [0.03, 0.05, 0.1] } })
      const { iris, glint } = read(colour, place, usual)
      expect(iris[0] / iris[2]).toBeGreaterThan(2)
      expect(luminance(...iris) / luminance(...brown)).toBeGreaterThan(0.6)
      expect(luminance(...iris) / luminance(...brown)).toBeLessThan(1.6)
      expect(glint!.power[2]).toBeGreaterThan(glint!.power[0])
      expect(Math.hypot(glint!.at[0] - at[0], glint!.at[1] - at[1])).toBeLessThan(0.3)
    })

  for (const pupil of [0.2, 0.42])
    it(`tell how wide a pupil of ${pupil} is`, () => {
      const { colour, place } = photograph(10, 0.9, { iris: [0.12, 0.15, 0.16], pupil })
      const { aperture, glint } = read(colour, place, usual)
      expect(Math.abs(aperture - pupil)).toBeLessThan(0.07)
      expect(glint).toBeNull()
    })

  it('show their hue beside what they mirror when they are large', () => {
    // a white wall in the middle of the iris
    const wall = { at: [-0.1, -0.05] as [number, number], radius: 0.5, colour: [0.12, 0.12, 0.12] as Vec3 }
    const hue = (iris: Vec3) => {
      const { colour, place } = photograph(16, 1.2, { iris, pupil: 0.3, lamp: wall })
      const { calm, white } = unmixEye(colour, place, usual)
      return irisHue(calm!, white)
    }
    const [brown, hazel, blue] = ([[0.05, 0.022, 0.01], [0.08, 0.055, 0.025], [0.04, 0.062, 0.08]] as Vec3[]).map(hue)
    expect(brown.cool).toBeLessThan(0.1)
    expect(hazel.cool).toBeLessThan(0.5)
    expect(hazel.red).toBeLessThan(brown.red)
    expect(hazel.red).toBeGreaterThan(1.15)
    expect(blue.cool).toBeGreaterThan(0.85)
    // nearly black ones are brown, whatever shines on them
    expect(irisHue([0.004, 0.004, 0.005], [0.5, 0.46, 0.44]).cool).toBeLessThan(0.1)
  })

  it('know light irises from dark ones that mirror the sky, in light of any colour', () => {
    const lamps: Vec3[] = [[1, 1, 1], [1.3, 0.95, 0.6], [0.7, 0.9, 1.3]]
    const white: Vec3 = [0.56, 0.52, 0.49]
    const judge = (own: Vec3, lamp: Vec3) => lightEyes(own.map((v, c) => v * lamp[c]) as Vec3, white.map((v, c) => v * lamp[c]) as Vec3)
    for (const lamp of lamps) {
      for (const blue of [[0.08, 0.12, 0.15], [0.12, 0.13, 0.12], [0.2, 0.24, 0.24]] as Vec3[]) expect(judge(blue, lamp)).toBeGreaterThan(0.8)
      // brown, brown below a white sky, and black below a blue one
      for (const brown of [[0.1, 0.045, 0.02], [0.13, 0.09, 0.07], [0.05, 0.05, 0.08]] as Vec3[]) expect(judge(brown, lamp)).toBeLessThan(0.2)
    }
  })
})

describe('the white of an eye', () => {
  // in the light of an evening in a street, with brown skin
  const lamp: Vec3 = [0.9, 0.62, 0.45]
  const skin: Vec3 = [0.4, 0.22, 0.15]
  const usual = WHITE.map((v, c) => v * lamp[c] * 0.2) as Vec3
  const lid = skin.map((v, c) => v * lamp[c] * 0.25) as Vec3
  const black = lamp.map((v, c) => v * [0.02, 0.0145, 0.018][c]) as Vec3

  it('is not the rim of a lid in the shade, beside which black irises look blue', () => {
    expect(lightEyes(black, lid)).toBeGreaterThan(0.9)
    const white = whiteOf(lid, usual, skin)
    white.forEach((v, c) => expect(v).toBeCloseTo(usual[c], 2))
    expect(lightEyes(black, white)).toBe(0)
  })

  it('stays as it is when it is light, in a photo that was tinted red', () => {
    const tinted = usual.map((v, c) => v * [2.4, 1.3, 1.6][c]) as Vec3
    expect(whiteOf(tinted, usual, skin)).toEqual(tinted)
  })

  it('stays as it is when it is dark, but not red', () => {
    const shaded = usual.map((v) => v * 0.4) as Vec3
    whiteOf(shaded, usual, skin).forEach((v, c) => expect(v).toBeCloseTo(shaded[c], 6))
  })
})

describe('irises below black brows', () => {
  it('are brown when only half of what they show is cool, as behind glasses', () => {
    const [cool, red, blue] = brownBelow(1, 0.5, 1.16, 0.6)
    expect(cool).toBeLessThan(0.05)
    expect(red).toBeGreaterThan(2)
    expect(blue).toBeLessThan(0.4)
  })
  it('stay blue when they are clearly blue, and hazel below brown brows', () => {
    expect(brownBelow(1, 0.95, 0.8, 1.1)).toEqual([0.95, 0.8, 1.1])
    expect(brownBelow(0.5, 0.4, 1.3, 0.5)).toEqual([0.4, 1.3, 0.5])
  })
})
