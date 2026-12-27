import { describe, expect, it } from 'vitest'
import { plane } from '@/core/image'
import { besideThings, carriedThings, dressedBands, heldThings, looseCloth, withoutBackground } from '@/fit/worn'
import type { ClassMap } from '@/photo/types'

describe('what the classes say about a person', () => {
  const [w, h] = [20, 10]
  const at = (value: (i: number) => number) => ({ ...plane(w, h), data: Float32Array.from({ length: w * h }, (_, i) => value(i)) })
  const classes: ClassMap = {
    background: at((i) => (i % w < 10 ? 0.8 : 1)),
    hair: at(() => 0),
    bodySkin: at((i) => (i % w < 10 ? 0.04 : 0)),
    faceSkin: at(() => 0),
    clothes: at((i) => (i % w < 5 ? 0.16 : i % w < 10 ? 0.02 : 0)),
    other: at(() => 0),
  }
  const mask = at((i) => (i % w < 12 ? 1 : 0))
  const inside = Uint8Array.from({ length: w * h }, (_, i) => (i % w < 11 ? 1 : 0))
  const out = withoutBackground(classes, mask, inside)

  it('does not take leggings on a grey road for the road', () => {
    expect(out.clothes.data[3]).toBeCloseTo(0.8, 3)
    expect(out.background.data[3]).toBe(0)
  })

  it('goes on where the classes say nothing, but only within the person', () => {
    expect(out.clothes.data[8]).toBeCloseTo(0.8, 3)
    expect(out.clothes.data[15]).toBe(0)
    expect(out.background.data[15]).toBe(1)
  })
})

describe('something that the networks have no name for', () => {
  const n = 120
  const at = (value: (x: number, y: number) => number) => ({ ...plane(n, n), data: Float32Array.from({ length: n * n }, (_, i) => value(i % n, Math.floor(i / n))) })
  // a tan jacket ends in a tail beside black trousers
  const tail = (x: number, y: number) => x >= 60 && x < 80 && y >= 70 && y < 95
  const run = (colour: number[]) => {
    const pixel = (x: number, y: number) => (tail(x, y) ? colour : y < 70 ? [170, 140, 100] : [25, 25, 30])
    const zero = at(() => 0)
    const classes: ClassMap = { background: zero, hair: zero, bodySkin: zero, faceSkin: zero, clothes: at((x, y) => (tail(x, y) ? 0.3 : 1)), other: at((x, y) => (tail(x, y) ? 0.7 : 0)) }
    const image = { width: n, height: n, data: Uint8ClampedArray.from({ length: n * n * 4 }, (_, o) => pixel((o >> 2) % n, Math.floor((o >> 2) / n))[o % 4] ?? 255) }
    return carriedThings({ size: n, classes, image } as never, { mask: at(() => 1), crotch: 0.8, shoulder: 1.4 }, new Uint8Array(n * n).fill(1), new Float32Array(n * n).fill(0.8), 400)
  }

  it('is the tail of a jacket below the same cloth, and a bag otherwise', () => {
    expect(run([172, 141, 103])).toBeNull()
    expect(run([150, 20, 30])?.[80 * n + 70]).toBe(1)
  })
})

describe('something flat under the arm that the network calls background', () => {
  const n = 120
  /** Pixels per metre: the laptop is 20 cm wide. */
  const scale = 200
  const at = (value: (x: number, y: number) => number) => ({ ...plane(n, n), data: Float32Array.from({ length: n * n }, (_, i) => value(i % n, Math.floor(i / n))) })
  const run = ({ low = 90, hand = true, colour = [200, 195, 190] }) => {
    const thing = (x: number, y: number) => x >= 40 && x < 80 && y >= 50 && y < low
    const fingers = (x: number, y: number) => hand && x >= 80 && x < 90 && y >= 60 && y < 70
    const person = (x: number, y: number) => x >= 20 && x < 100
    const view = {
      size: n,
      classes: {
        background: at((x, y) => (thing(x, y) || !person(x, y) ? 1 : 0)),
        hair: at(() => 0), bodySkin: at((x, y) => (fingers(x, y) ? 1 : 0)), faceSkin: at(() => 0), other: at(() => 0),
        clothes: at((x, y) => (person(x, y) && !thing(x, y) && !fingers(x, y) ? 1 : 0)),
      },
      image: { width: n, height: n, data: Uint8ClampedArray.from({ length: n * n * 4 }, (_, i) => (i % 4 === 3 ? 255 : (thing((i >> 2) % n, Math.floor((i >> 2) / n)) ? colour : [25, 25, 30])[i % 4])) },
    }
    return heldThings(view, at((x, y) => (person(x, y) || thing(x, y) ? 1 : 0)), Uint8Array.from({ length: n * n }, (_, i) => (person(i % n, 0) || thing(i % n, Math.floor(i / n)) ? 1 : 0)), scale)
  }

  it('is a laptop in the hand', () => expect(run({})).toHaveLength(40 * 40))
  it('is no belt, which is thin', () => expect(run({ low: 59 })).toHaveLength(0))
  it('is nothing carried without a hand, or in the colour of the clothes', () => {
    expect(run({ hand: false })).toHaveLength(0)
    expect(run({ colour: [32, 32, 36] })).toHaveLength(0)
  })
})

describe('a coat beside shopping bags', () => {
  const n = 120
  const at = (value: (x: number, y: number) => number) => ({ ...plane(n, n), data: Float32Array.from({ length: n * n }, (_, i) => value(i % n, Math.floor(i / n))) })
  // the network is sure about the coat above, half sure about its lower panel, and the bag hangs right beside that
  const panel = (x: number, y: number) => x >= 40 && x < 70 && y >= 60 && y < 100
  const bag = (x: number, y: number) => x >= 70 && x < 100 && y >= 60 && y < 100
  const run = (of: number[], sure = 0.5) => {
    const pixel = (x: number, y: number) => (bag(x, y) ? [230, 230, 225] : panel(x, y) ? of : [92, 22, 34])
    const zero = at(() => 0)
    const clothes = at((x, y) => (bag(x, y) ? 0.02 : panel(x, y) ? 1 - sure : x >= 40 && x < 100 && y < 60 ? 1 : 0))
    const other = at((x, y) => (bag(x, y) ? 0.95 : panel(x, y) ? sure : 0))
    const image = { width: n, height: n, data: Uint8ClampedArray.from({ length: n * n * 4 }, (_, o) => pixel((o >> 2) % n, Math.floor((o >> 2) / n))[o % 4] ?? 255) }
    const mask = at((x, y) => (x >= 40 && x < 100 && y < 100 ? 1 : 0))
    const inside = Uint8Array.from({ length: n * n }, (_, i) => (i % n < 70 ? 1 : 0))
    return carriedThings({ size: n, classes: { background: zero, hair: zero, bodySkin: zero, faceSkin: zero, clothes, other }, image } as never, { mask, crotch: 0.8, shoulder: 1.4 }, inside, new Float32Array(n * n).fill(0.8), 400)
  }

  it('keeps its lower panel, which goes on in its colour', () => {
    const out = run([88, 24, 36])
    expect(out?.[80 * n + 85]).toBe(1)
    expect(out?.[80 * n + 50]).toBe(0)
  })
  it('keeps it also where the network only sees the bags', () => {
    const out = run([88, 24, 36], 0.95)
    expect(out?.[80 * n + 85]).toBe(1)
    expect(out?.[80 * n + 50]).toBe(0)
  })
  it('does not lend its colour to something else that hangs in front of it', () => {
    expect(run([40, 90, 160])?.[80 * n + 50]).toBe(1)
  })
})

describe('a part of a bag that the network takes for cloth', () => {
  const n = 60
  // trousers on the left, a sock further down, and beside them a bag whose lower half is called cloth
  const at = (is: (x: number, y: number) => boolean) => Float32Array.from({ length: n * n }, (_, i) => (is(i % n, Math.floor(i / n)) ? 1 : 0))
  const lower = (x: number, y: number) => x >= 34 && x < 50 && y >= 30 && y < 50
  const clothes = at((x, y) => (x >= 10 && x < 25 && y < 40) || lower(x, y) || (x >= 12 && x < 20 && y >= 50))
  const run = (inside: (x: number) => boolean) =>
    looseCloth({ size: n, classes: { clothes: { ...plane(n, n), data: clothes } } } as never, { ...plane(n, n), data: at(() => true) }, Uint8Array.from(at((x) => inside(x))), Uint8Array.from(at((x, y) => x >= 34 && x < 50 && y >= 10 && y < 30)), 2)

  it('goes with the rest of the bag', () => {
    const loose = run((x) => x < 28)
    expect(loose).toHaveLength(16 * 20)
    expect(loose.every((i) => lower(i % n, Math.floor(i / n)))).toBe(true)
  })
  it('stays when it is on the body', () => expect(run(() => true)).toHaveLength(0))
})

describe('the street between a skirt and a bag', () => {
  const size = 60
  const plane = (value: (x: number, y: number) => number) => ({ width: size, height: size, data: Float32Array.from({ length: size * size }, (_, i) => value(i % size, Math.floor(i / size))) })
  const none = plane(() => 0)
  // a skirt up to column 20, the street up to 30 and a bag beyond it; the avatar is two columns too wide
  const classes = (street: number) => ({ hair: none, bodySkin: none, faceSkin: none, other: none, clothes: plane((x) => (x < 20 ? 1 : street)) })
  const run = (street: number, wide = 22) => besideThings(classes(street), plane(() => 1), Uint8Array.from({ length: size * size }, (_, i) => (i % size < wide ? 1 : 0)), Uint8Array.from({ length: size * size }, (_, i) => (i % size >= 30 ? 1 : 0)), 200)
  it('belongs to nobody', () => {
    const out = run(0.1)
    expect(out[30 * size + 25]).toBe(1)
    expect(out[30 * size + 20]).toBe(1)
    expect(out[30 * size + 19]).toBe(0)
    expect(out[30 * size + 35]).toBe(0)
  })
  it('is no street where the network sees cloth, or well within the body', () => {
    expect(run(0.8).some((v) => v)).toBe(false)
    expect(run(0.1, 45)[30 * size + 20]).toBe(0)
  })
})

describe('legs in another colour than the face', () => {
  const N = null
  it('wear sheer tights from top to bottom, whatever shines through at the knees', () => {
    expect(dressedBands([N, 25, 37, 27, 22, 23, 28, N, 26, 25, 21, 24, 22, 26, 31, 23, 36, 37])?.slice(1)).toEqual(Array(17).fill(true))
    expect(dressedBands([N, N, N, 24, 22, 23, 23, N, 26, 22, 26, 29, 26, 23, 23, 33, 37])?.slice(3)).toEqual(Array(14).fill(true))
  })
  it('wear socks up to where they end', () => {
    expect(dressedBands([40, 41, 40, 42, 40, 41, 39, 40, 5, 6, 4, 5])).toEqual([...Array(8).fill(true), ...Array(4).fill(false)])
  })
  it('are bare in a shadow, with a graze, and when they are tanned', () => {
    expect(dressedBands([12, 14, 30, 28, 13, 12, 11, 10])).toBeNull()
    expect(dressedBands([18, 19, 18, 17.5, 18, 19, 25, 18])).toBeNull()
  })
})
