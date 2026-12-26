import { describe, expect, it } from 'vitest'
import { hideBelt, levelRing, readBelt, wearBelt } from '@/bake/belt'
import { emptyFill } from '@/bake/quilt'
import { linearToLab } from '@/core/image'

const [W, H] = [400, 300]
const [SHIRT, WHITE, LEATHER, STEEL] = [[0.03, 0.05, 0.12], [0.85, 0.84, 0.8], [0.35, 0.1, 0.04], [0.2, 0.19, 0.17]]

/** A trunk seen from the front: shirt, a belt of `tall` rows with a buckle, white trousers. */
function scene(tall: number) {
  const cells = W * H
  const [own, lab, lit] = [new Float32Array(cells * 3), new Float32Array(cells * 3), new Float32Array(cells * 3).fill(1)]
  const [open, known, label] = [new Uint8Array(cells), new Uint8Array(cells), new Int8Array(cells).fill(-1)]
  for (let r = 0; r < H; r++)
    for (let c = 100; c < 300; c++) {
      const i = r * W + c
      const [begin, belt] = [220, r >= 220 && r < 220 + tall]
      const colour = belt ? (c > 190 && c < 212 ? STEEL : LEATHER) : r < begin ? SHIRT : WHITE
      own.set(colour, i * 3)
      lab.set(linearToLab(colour[0], colour[1], colour[2]), i * 3)
      open[i] = known[i] = 1
      label[i] = r < begin ? 0 : 1
    }
  const roll = { part: 0, columns: W, rows: H, triangle: new Int32Array(cells), high: 1.5, low: 0.9 }
  const look = { roll, known, firm: known.slice(), mixed: new Uint8Array(cells), label, own, lab, lit, soft: own.slice(), around: new Float32Array(cells), along: new Float32Array(cells), glimpse: { open, own: own.slice(), lit: lit.slice() } }
  return { look, cells }
}

describe('belts', () => {
  it('are found with their colour, width and height', () => {
    const { look } = scene(18)
    const belt = readBelt(look as never, [], look.glimpse, [0], 1)!
    expect(belt).not.toBeNull()
    expect(Math.abs(belt.tall - 18)).toBeLessThanOrEqual(2)
    for (const c of [0, 150, 280]) expect(Math.abs(belt.top[c] - 220)).toBeLessThanOrEqual(3)
    expect(belt.colour[0]).toBeCloseTo(LEATHER[0], 1)
    expect(belt.seen[230 * W + 200]).toBe(2)
    expect(belt.seen[230 * W + 150]).toBe(1)
  })

  it('are not made up where shirt meets trousers', () => {
    const { look } = scene(0)
    expect(readBelt(look as never, [], look.glimpse, [0], 1)).toBeNull()
  })

  it('are no bare skin', () => {
    const { look } = scene(18)
    for (let i = 220 * W; i < 238 * W; i++) if (look.glimpse.open[i]) look.glimpse.open[i] = 2
    expect(readBelt(look as never, [], look.glimpse, [0], 1)).toBeNull()
  })

  it('go on around the back in the colour of the leather', () => {
    const { look, cells } = scene(18)
    const belt = readBelt(look as never, [], look.glimpse, [0], 1)!
    hideBelt(look as never, belt)
    expect(look.known[230 * W + 150]).toBe(0)
    const back = { label: Int8Array.from({ length: cells }, (_, i) => (i < 226 * W ? 0 : 1)), tone: new Float32Array(cells * 3).fill(0.8) }
    const fill = emptyFill(cells)
    wearBelt(look as never, back, fill, belt)
    const behind = (belt.top[10] + 8) * W + 10
    expect(back.label[behind]).toBe(1)
    expect(back.tone[behind * 3]).toBeCloseTo(belt.colour[0])
    expect(belt.seen[fill.r1[behind] * W + fill.c1[behind]]).toBe(1)
    expect(look.known[230 * W + 150]).toBe(1)
  })
})

describe('the edge of a belt', () => {
  it('is straight where the cloth seems to bite into it', () => {
    const { look, cells } = scene(18)
    const belt = readBelt(look as never, [], look.glimpse, [0], 1)!
    hideBelt(look as never, belt)
    const bite = (belt.top[140] + belt.tall - 2) * W + 140
    belt.seen[bite] = 2
    look.glimpse.own.set(WHITE, bite * 3)
    const back = { label: Int8Array.from({ length: cells }, (_, i) => (i < 226 * W ? 0 : 1)), tone: new Float32Array(cells * 3).fill(0.8) }
    const fill = emptyFill(cells)
    wearBelt(look as never, back, fill, belt)
    expect(back.tone[bite * 3]).toBeCloseTo(belt.colour[0])
    expect(fill.c1[bite]).toBe(140)
    expect(belt.seen[fill.r1[bite] * W + 140]).toBe(1)
  })
})

describe('levelRing', () => {
  it('follows a slight tilt and ignores what sticks out', () => {
    const rows = Float32Array.from({ length: W }, (_, c) => (c < 100 || c > 300 ? NaN : c > 200 && c < 220 ? 240 : 200 + 4 * Math.sin((2 * Math.PI * c) / W)))
    const ring = levelRing(rows)
    expect(Math.abs(ring[110] - rows[110])).toBeLessThan(2)
    expect(Math.abs(ring[210] - 200)).toBeLessThan(3)
    expect(Math.abs(ring[0] - 200)).toBeLessThan(8)
  })
})

describe('a belt in the colour of the top', () => {
  it('is told from it by the waistband between the two, and goes on behind a bag', () => {
    const { look } = scene(18)
    const { own, open } = look.glimpse
    for (let r = 0; r < H; r++)
      for (let c = 100; c < 300; c++) {
        const i = r * W + c
        const colour = r < 214 || (r >= 220 && r < 238) ? WHITE : SHIRT
        // a dotted top, and a black bag in front of the belt
        own.set((c > 250 && r > 200) || (r < 210 && c % 24 < 5 && r % 20 < 6) ? SHIRT : colour, i * 3)
        look.lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
        look.label[i] = r < 238 ? 0 : 1
        open[i] = 1
      }
    const belt = readBelt(look as never, [], look.glimpse, [0], 1)!
    expect(belt).not.toBeNull()
    expect(Math.abs(belt.tall - 18)).toBeLessThanOrEqual(2)
    expect(belt.colour[0]).toBeCloseTo(WHITE[0], 1)
    expect(belt.seen[228 * W + 180]).toBe(1)
    expect(belt.seen[228 * W + 270]).toBe(0)
  })
})
