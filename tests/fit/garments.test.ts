import { describe, expect, it } from 'vitest'
import { corner, upward, hemOf, oneLegBare, sleeves, tidy } from '@/fit/garments'
import { plainlyTwo } from '@/fit/divide'
import { coatSides, endsOnLegs, jacketGoesOn, narrowAsALeg, neckOf, openShirt, overTrousers, skirtBetween, trousersBetween, wornOpen } from '@/fit/layers'
import { TRUNK } from '@/fit/shell'

const SIZE = 60
const CROTCH = 0.8

/** Two thighs side by side: part, height at rest and a surface that turns once per leg (trousers) or once in all (skirt). */
function legs(skirt: boolean, hidden: (x: number, y: number) => boolean) {
  const part = new Int8Array(SIZE * SIZE).fill(-1)
  const label = new Int8Array(SIZE * SIZE).fill(-1)
  const high = new Float32Array(SIZE * SIZE)
  const normals = { width: SIZE * 2, height: SIZE * 2, data: new Float32Array(SIZE * SIZE * 12) }
  for (let y = 10; y < SIZE; y++)
    for (let x = 10; x < 50; x++) {
      const i = y * SIZE + x
      high[i] = CROTCH - (y - 10) * 0.005
      if (hidden(x, y)) continue
      part[i] = x < 30 ? 4 : 3
      label[i] = 1
      const across = skirt ? (x - 30) / 20 : ((x - 10) % 20) / 10 - 1
      normals.data[(y * 2 * SIZE * 2 + x * 2) * 3] = Math.max(-1, Math.min(1, across))
    }
  return hemOf({ size: SIZE * 2, normals }, label, part, high, SIZE, CROTCH)
}

describe('cloth below the crotch', () => {
  it('is a skirt when it hangs across both legs', () => {
    expect(legs(true, () => false).hem).toBeLessThan(CROTCH - 0.2)
    expect(legs(false, () => false).hem).toBe(CROTCH)
  })
  it('stays a pair of trousers when hands hide one thigh', () => {
    expect(legs(false, (x, y) => x < 30 && y < 40).hem).toBe(CROTCH)
  })
  it('is not known where one leg hides the other down to the ankles', () => {
    expect(legs(true, () => false).unseen).toBeLessThan(0.03)
    expect(legs(true, (x, y) => x < 30 && y < 50).unseen).toBeGreaterThan(0.15)
  })
})

describe('islands of a garment', () => {
  /** A top above trousers, and four rows of the top's colour within the trousers from row `at` on. */
  const picture = (at: number) => {
    const best = new Uint8Array(40 * 60)
    const pixels = Array.from(best, (_, i) => i)
    const high = Float32Array.from(best, (_, i) => 1.5 - ((i / 40) | 0) * 0.02)
    for (let i = 0; i < best.length; i++) {
      const [x, y] = [i % 40, (i / 40) | 0]
      best[i] = y < (x < 20 ? 30 : 10) || (x > 25 && x < 38 && y >= at && y < at + 4) ? 0 : 1
    }
    tidy(best, pixels, Int32Array.from(pixels), 40, high)
    return best[(at + 1) * 40 + 30]
  }
  it('belong to the top beside its hem and to the trousers further down', () => {
    expect(picture(20)).toBe(0)
    expect(picture(45)).toBe(1)
  })
})

describe('the corner of an open coat', () => {
  it('may hang in front of a knee, but no boot joins it', () => {
    const size = 40
    const pixels = Array.from({ length: size * size }, (_, i) => i)
    const at = Int32Array.from(pixels)
    const row = (i: number) => (i / size) | 0
    // black down to row 15, and at one side to row 25; tights below, black boots from row 34 on
    const black = (i: number) => row(i) < 15 || (i % size < 12 && row(i) < 25) || row(i) >= 34
    const groups = Uint8Array.from(pixels, (i) => (black(i) ? 0 : 1))
    const legs = pixels.map((i) => (row(i) < 15 ? 0 : 1))
    const high = Float32Array.from(pixels, (i) => 0.8 - row(i) * 0.01)
    const low = corner(legs, pixels, at, size, groups, () => true, high)
    expect(legs[20 * size + 5]).toBe(2)
    expect(legs[20 * size + 30]).toBe(1)
    expect(legs[36 * size + 5]).toBe(1)
    expect(low).toBeCloseTo(0.56, 1)
  })

  it('leaves the tights to the legs where the dress in it ends further up', () => {
    // the coat hangs down to row 25 on the left, the dress beside it ends at row 15
    const size = 40
    const pixels = Array.from({ length: size * size }, (_, i) => i)
    const at = Int32Array.from(pixels)
    const row = (i: number) => Math.floor(i / size)
    const groups = Uint8Array.from(pixels, (i) => (row(i) < (i % size < 25 ? 25 : 15) ? 0 : 1))
    const legs = pixels.map((i) => (row(i) < 24 ? 0 : row(i) < 27 ? 2 : 1))
    upward(legs, pixels, at, size, groups, (k) => row(k) > 10)
    expect(legs[20 * size + 30]).toBe(1)
    expect(legs[20 * size + 10]).toBe(0)
    expect(legs[12 * size + 30]).toBe(0)
  })
})

describe('sleeves', () => {
  it('are on arms that wear cloth, not where a bare arm covers a little of the trousers', () => {
    // two arms of ten pixels per height: the left one is dressed, of the right one only the edge lies over cloth
    const part = Int8Array.from({ length: 200 }, (_, i) => (i % 20 < 10 ? 1 : 2))
    const high = Float32Array.from({ length: 200 }, (_, i) => 1 + Math.floor(i / 20) * 0.01)
    const cloth = Uint8Array.from({ length: 200 }, (_, i) => (i % 20 < 9 || i % 20 > 17 ? 1 : 0))
    const worn = sleeves(part, high, cloth)
    expect(worn.filter((v) => v).length).toBe(90)
    expect(worn.some((v, i) => v && part[i] === 2)).toBe(false)
  })
})

describe('a long coat', () => {
  /** Sleeves in the first rows, then thighs and shins; `thigh` tells where the colour of the shins shows. */
  const run = (thigh: (x: number, y: number) => boolean) => {
    const pixels = Array.from({ length: 60 * 60 }, (_, i) => i)
    const legs = (i: number) => i >= 20 * 60
    const red = pixels.map((i) => (i >= 45 * 60 || (legs(i) && thigh(i % 60, Math.floor(i / 60))) ? 1 : 0))
    return overTrousers({
      best: new Uint8Array(3600),
      pixels,
      size: 60,
      lab: Float32Array.from({ length: 3 * 3600 }, (_, o) => (red[Math.floor(o / 3)] ? [35, 45, 15] : [8, 0, 0])[o % 3]),
      groups: Uint8Array.from(red),
      part: Int8Array.from(pixels, (i) => (legs(i) ? 3 + (i % 2) : 1)),
      high: Float32Array.from(pixels, (i) => 1.2 - Math.floor(i / 60) * 0.02),
    }, 0.4, 0.8, 1.3)
  }

  it('that is open shows the trousers up to the crotch', () => {
    const found = run((x) => x > 35)
    expect(found?.[30 * 60 + 50]).toBe(1)
    expect(found?.[30 * 60 + 10]).toBe(0)
  })

  it('that is closed, or a skirt over tights, does not', () => {
    expect(run(() => false)).toBeNull()
  })

  it('has no trousers where only folds of a dark skirt look like the tights below it', () => {
    expect(run((x, y) => (x + 2 * y) % 5 === 0)).toBeNull()
  })
})

describe('what hangs across both legs where the photo ends', () => {
  /** A trunk of 40 by 40 pixels, whose cloth is dark but for the pixels that are `pale`. */
  const open = (pale: (x: number, y: number) => boolean) => {
    const pixels = Array.from({ length: 1600 }, (_, i) => i)
    return wornOpen({ best: pixels.map(() => 0), pixels, size: 40, part: new Int8Array(1600), high: Float32Array.from(pixels, (i) => 1.3 - Math.floor(i / 40) * 0.0125), lab: Float32Array.from({ length: 4800 }, (_, i) => (i % 3 ? 0 : pale(Math.floor(i / 3) % 40, Math.floor(i / 120)) ? 70 : 12)) }, 0.8, 1.3)
  }
  it('is a coat when other cloth shows between its sides', () => {
    expect(open((x) => x > 12 && x < 24)).toBe(true)
    // turned away a little, one side is narrow
    expect(open((x) => x > 20 && x < 35)).toBe(true)
  })
  it('is a dress when it is of one cloth, has a stripe, a pale yoke or two halves', () => {
    expect(open(() => false)).toBe(false)
    expect(open((x) => x > 18 && x < 22)).toBe(false)
    expect(open((x, y) => y < 14 && x > 8 && x < 32)).toBe(false)
    expect(open((x) => x > 19)).toBe(false)
  })
})

describe('the lower half of an open jacket in the shade of crossed arms', () => {
  // sleeves in the first ten rows, and below them something darker of which nobody knows yet what it is
  const run = (lower: number[], pale: (x: number) => boolean) => {
    const pixels = Array.from({ length: 1600 }, (_, i) => i)
    const arms = (i: number) => i < 400
    return jacketGoesOn({
      best: pixels.map((i) => (arms(i) ? 0 : 1)), pixels, size: 40, part: Int8Array.from(pixels, (i) => (arms(i) ? 1 : i < 1000 ? 0 : 3)), high: Float32Array.from(pixels, (i) => 1.1 - Math.floor(i / 40) * 0.0125),
      lab: Float32Array.from(pixels.flatMap((i) => (arms(i) ? [38, 2, 3] : pale(i % 40) ? [80, 0, 8] : lower))),
    }, 0.6)
  }
  it('is no skirt when a shirt shows between its sides', () => expect(run([20, 1, 0], (x) => x > 14 && x < 24)).toBe(true))
  it('is a skirt when it is closed or of another dye', () => {
    expect(run([20, 1, 0], () => false)).toBe(false)
    expect(run([30, 40, 20], (x) => x > 14 && x < 24)).toBe(false)
  })
})

describe('the colours of a top and what is below it', () => {
  // white, dark green and a scarf that shares its colour with the skirt
  const [white, green] = [[88, 0, 4], [18, -8, 3]]
  const run = (top: (k: number) => number[], below: (k: number) => number[]) => {
    const pixels = Array.from({ length: 400 }, (_, k) => k)
    return plainlyTwo(pixels.map((k) => (k < 200 ? 0 : 1)), pixels, Float32Array.from(pixels.flatMap((k) => (k < 200 ? top(k) : below(k)))))
  }
  it('are two in spite of a scarf', () => expect(run((k) => (k % 4 ? white : green), () => green)).toBe(true))
  it('are one on a dress, also with a print', () => {
    expect(run(() => white, () => [80, 1, 5])).toBe(false)
    expect(run((k) => (k % 2 ? white : green), (k) => (k % 2 ? green : white))).toBe(false)
  })
})

describe('a skirt below an open coat', () => {
  const pixels = Array.from({ length: 1600 }, (_, i) => i)
  const high = Float32Array.from(pixels, (i) => 0.9 - Math.floor(i / 40) * 0.015)
  const part = Int8Array.from(pixels, (i) => (i % 40 < 20 ? 3 : 4))
  const run = (top: (x: number, y: number) => boolean, colour: number[]) => {
    const best = pixels.map((i) => (top(i % 40, Math.floor(i / 40)) ? 0 : 1))
    return coatSides({ best, pixels, size: 40, part, high, lab: Float32Array.from(best.flatMap((g) => (g ? [30, 0, -4] : colour))) }, 0.9)
  }
  it('has the sides of the coat beside it', () => {
    const sides = run((x, y) => (x < 10 || x > 30) && y < 24, [20, 25, 8])!
    expect(sides[0]).toBeCloseTo(0.9 - 23 * 0.015, 3)
  })
  it('is told from the lower half of a dress and from a coat of its own colour', () => {
    expect(run((_, y) => y < 18, [20, 25, 8])).toBeNull()
    expect(run((x, y) => (x < 10 || x > 30) && y < 24, [31, 0, -4])).toBeNull()
  })
  it('goes with tights when both legs have them, and not when a bag hangs beside one', () => {
    const mask = { width: 40, height: 40, channels: 1 as const, data: new Float32Array(1600).fill(1) }
    const below = (cloth: (x: number) => boolean) => pixels.map((i) => (i >= 800 && cloth(i % 40) ? 1 : 0))
    expect(oneLegBare(below(() => true), pixels, part, high, mask, 40, 0.6)).toBe(false)
    expect(oneLegBare(below((x) => x > 32), pixels, part, high, mask, 40, 0.6)).toBe(true)
  })
})

describe('what shows between the sides of an open coat', () => {
  /** Legs from the crotch down to the ankle. `cloth` gives the colour (Lab) for a height. */
  const between = (cloth: (high: number) => number[]) => {
    const size = 40
    const pixels = Array.from({ length: size * size }, (_, i) => i)
    const high = Float32Array.from(pixels, (i) => 0.8 - Math.floor(i / size) * 0.018)
    const lab = Float32Array.from({ length: pixels.length * 3 }, (_, i) => cloth(high[Math.floor(i / 3)])[i % 3])
    return trousersBetween({ best: pixels.map(() => 1), pixels, lab, part: new Int8Array(pixels.length).fill(3), high }, 0.55, 0.8)
  }
  it('are trousers when they go on to the shins in one hue, also in the shade', () => {
    expect(between((h) => (h > 0.5 ? [37, 43, 11] : [13, 22, 6]))).toBe(true)
  })
  it('may be a skirt above tights or bare legs, and above black ones nobody can tell', () => {
    expect(between((h) => (h > 0.5 ? [37, 43, 11] : [15, 1, 1]))).toBe(false)
    expect(between((h) => (h > 0.5 ? [37, 43, 11] : [60, 16, 22]))).toBe(false)
    expect(between(() => [15, 1, 1])).toBe(false)
  })
})

describe('cloth in an open coat that covers both legs without a gap', () => {
  const size = 60
  /** Cloth from the hip to the ankles in pixels of one centimetre: `width` tells how wide it is at a height. */
  const hangs = (width: (h: number) => number, end = 0.12) => {
    const pixels = [...Array(size * size).keys()].filter((i) => {
      const h = 0.8 - Math.floor(i / size) * 0.0125
      return h > end && Math.abs((i % size) - 30) * 0.02 < width(h)
    })
    const high = Float32Array.from({ length: size * size }, (_, i) => 0.8 - Math.floor(i / size) * 0.0125)
    return narrowAsALeg({ best: pixels.map(() => 1), pixels, size, part: new Int8Array(size * size).fill(3), high }, end, 0.5, () => 0.01)
  }
  it('is trousers when it is as narrow as one leg along the shins, as on somebody who crosses the legs', () => {
    expect(hangs((h) => (h > 0.5 ? 0.24 : 0.13))).toBe(true)
  })
  it('is a skirt when it stays wider than a leg, and nobody knows when it ends at the knees', () => {
    expect(hangs((h) => (h > 0.5 ? 0.34 : 0.3))).toBe(false)
    expect(hangs((h) => (h > 0.5 ? 0.24 : 0.13), 0.44)).toBe(false)
  })
})

describe('where cloth in an open coat ends', () => {
  const size = 80
  const height = (i: number) => 0.76 - Math.floor(i / size) * 0.0075
  /** Rows of three quarters of a centimetre from the hip down: `width` in pixels and the colour group at a height. */
  const hangs = (width: (h: number) => number, group: (h: number) => number) => {
    const pixels = [...Array(size * size).keys()].filter((i) => height(i) > 0.17 && Math.abs((i % size) - 40) < width(height(i)) / 2)
    const lab = Float32Array.from({ length: size * size * 3 }, (_, k) => (k % 3 ? 0 : 20 + 6 * group(height((k - (k % 3)) / 3))))
    return { best: pixels.map(() => 1), pixels, size, lab, groups: Uint8Array.from(pixels, (i) => group(height(i)) + (i % 2)), part: new Int8Array(size * size).fill(3), high: Float32Array.from({ length: size * size }, (_, i) => height(i)) }
  }
  const ends = (width: (h: number) => number, group: (h: number) => number) => endsOnLegs(hangs(width, group), 0.74, 0.47)
  it('is a hem when the colours change and the outline jumps inwards', () => {
    expect(ends((h) => (h > 0.48 ? 30 : 20), (h) => (h > 0.48 ? 0 : 4))).toBeCloseTo(0.48, 1)
  })
  it('is no hem in a shadow, and none where trousers only get narrower', () => {
    expect(ends((h) => 14 + h * 24, (h) => (h > 0.48 ? 0 : 4))).toBeNull()
    expect(ends((h) => (h > 0.48 ? 30 : 20), () => 0)).toBeNull()
  })
  it('is where a skirt ends also when the legs below it touch each other in tights, and nowhere on crossed legs in slim trousers', () => {
    // two crossed legs are 14 cm wide along the shins, with and without a skirt above them
    const legs = (h: number) => (h > 0.48 ? 30 : 14)
    const below = (group: (h: number) => number) => skirtBetween(hangs(legs, group), { from: 0.74, spans: 0.18 }, 0.78, 0.47, () => 0.01)
    const skirt = below((h) => (h > 0.48 ? 0 : 4))
    expect(skirt?.hem).toBeCloseTo(0.48, 1)
    expect(skirt?.told).toBe(true)
    expect(below(() => 0)).toBeNull()
  })
})

describe('an open jacket in a portrait', () => {
  const size = 80
  /** Shoulders that the right edge cuts off: the neck is at column 30, the shirt between the columns 20 and 40, and the photo ends at row 70. */
  const picture = (jacket: number[], shirt: number[]) => {
    const cloth = new Uint8Array(size * size)
    const part = new Int8Array(size * size).fill(-1)
    const high = new Float32Array(size * size)
    const lab = new Float32Array(size * size * 3)
    const skin = (i: number) => i % size > 23 && i % size < 37 && Math.floor(i / size) < 45
    for (let i = 0; i < size * 70; i++) {
      const [x, y] = [i % size, Math.floor(i / size)]
      high[i] = 1.6 - y * 0.004
      if (y < 30) continue
      part[i] = x < 6 ? 1 : x > 70 ? 2 : TRUNK
      if (skin(i)) continue
      cloth[i] = 1
      lab.set(x >= 20 && x < 40 ? shirt : jacket, i * 3)
    }
    const pixels = [...cloth.keys()].filter((i) => cloth[i])
    const groups = Uint8Array.from(pixels, (i) => (i % size >= 20 && i % size < 40 ? 1 : 0))
    const neck = neckOf(cloth, size, skin, (i) => skin(i) && i < size * 20)
    return { neck, side: openShirt({ best: pixels.map(() => 0), pixels, size, lab, groups, part, high }, true, neck), pixels }
  }
  it('has its middle below the neck and shows the shirt', () => {
    const { neck, side, pixels } = picture([39, 12, 21], [91, 2, 1])
    expect(Math.abs((neck ?? 0) - 30)).toBeLessThan(2)
    expect(side?.[pixels.indexOf(60 * size + 30)]).toBe(1)
    expect(side?.[pixels.indexOf(60 * size + 60)]).toBe(0)
  })
  it('is left to the light when only that differs', () => {
    expect(picture([39, 4, 3], [91, 2, 1]).side).toBeNull()
  })
})
