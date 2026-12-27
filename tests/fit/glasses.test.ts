import { describe, expect, it } from 'vitest'
import { bulging, insideOf, traceGlasses } from '@/fit/glasses'
import { EDGE, HALF, LENS, lensAt, MM, outlineAt, RIM, wearing } from './spectacles'

/** Largest and usual distance between a traced edge and the true one, in millimetres, measured across the edge. */
function apart(traced: (u: number, v: number) => number, real: (u: number, v: number) => number): { usual: number; most: number } {
  const list: number[] = []
  for (let u = 14 * MM; u < 60 * MM; u += MM) for (let v = -34 * MM; v < 20 * MM; v += MM) if (Math.abs(real(u, v)) < 0.5 * MM) list.push(Math.abs(traced(u, v) - real(u, v)) / MM)
  list.sort((a, b) => a - b)
  return { usual: list[list.length >> 1], most: list[Math.floor(list.length * 0.95)] }
}

describe('glasses in a photo', () => {
  for (const { name, aside, dark, shadow = false, glint = false, most = 2 } of [
    { name: 'sunglasses from the front', aside: 0, dark: true },
    { name: 'sunglasses from the side', aside: 0.6, dark: true },
    { name: 'clear glasses from the front', aside: 0, dark: false },
    { name: 'clear glasses from the other side', aside: -0.55, dark: false },
    { name: 'sunglasses whose arm throws a shadow on the cheek', aside: 0.6, dark: true, shadow: true, most: 3 },
    { name: 'sunglasses that mirror light along their upper edge', aside: 0.4, dark: true, glint: true },
  ])
    it(`are traced within a millimetre: ${name}`, { timeout: 90_000 }, async () => {
      const { input } = await wearing({ aside, dark, shadow, glint })
      const found = traceGlasses(input)!
      expect(found).not.toBeNull()
      const outline = apart((u, v) => Math.max(found.frame(u, v), found.lens(u, v)), outlineAt)
      const lens = apart(found.lens, lensAt)
      expect(outline.usual).toBeLessThan(0.8)
      expect(outline.most).toBeLessThan(most)
      expect(lens.usual).toBeLessThan(0.8)
      expect(lens.most).toBeLessThan(most)
      expect(Math.abs(found.half / MM - HALF)).toBeLessThan(3)
      expect(Math.abs(found.rim / MM - RIM)).toBeLessThan(1)
      expect(found.thin).toBe(false)
      expect(found.middle[0] / MM).toBeCloseTo(LENS[0], -0.3)
    })

  for (const aside of [0, 0.35])
    it(`are traced without rims too, along the fine edge of the glass${aside ? ', from the side' : ''}`, { timeout: 90_000 }, async () => {
      const { input } = await wearing({ aside, dark: false, fine: true })
      const found = traceGlasses(input)!
      expect(found).not.toBeNull()
      const lens = apart((u, v) => found.lens(u, v) + (EDGE / 2) * MM, lensAt)
      expect(lens.usual).toBeLessThan(0.8)
      expect(lens.most).toBeLessThan(2.5)
      expect(found.thin).toBe(true)
      expect(Math.abs(found.half / MM - HALF)).toBeLessThan(5)
      // a bar over the nose holds both glasses, with nothing above and below it
      expect(found.frame(0, 2 * MM)).toBeGreaterThan(0)
      for (const v of [8, -4]) expect(found.frame(0, v * MM)).toBeLessThan(0)
    })

  it('have lenses that bulge outwards everywhere', () => {
    const rays = 96
    const oval = Float64Array.from({ length: rays }, (_, n) => 1 / Math.hypot(Math.cos((n / rays) * 2 * Math.PI) / 25, Math.sin((n / rays) * 2 * Math.PI) / 18))
    bulging(oval).forEach((r, n) => expect(r).toBeCloseTo(oval[n], 6))
    const dented = oval.map((r, n) => (n > 20 && n < 28 ? r - 2 : r))
    bulging(dented).forEach((r, n) => {
      expect(r).toBeGreaterThanOrEqual(dented[n])
      expect(Math.abs(r - oval[n])).toBeLessThan(0.7)
    })
  })

  it('have dark lenses that keep an even distance from the outline, whatever is mirrored in them', () => {
    const rays = 96
    const [wide, high, rim] = [29, 21, 3.4]
    const oval = (turn: number, less: number) => 1 / Math.hypot(Math.cos(turn) / (wide - less), Math.sin(turn) / (high - less))
    const body = (u: number, v: number) => (oval(Math.atan2(v, u), 0) - Math.hypot(u, v) / MM) * MM
    // light on the upper edge of the rim pulls the line outwards, a dark place in the glass draws it in
    const found = Float64Array.from({ length: rays }, (_, n) => (oval((n / rays) * 2 * Math.PI, rim) + (n > 14 && n < 24 ? 2.2 : n > 30 && n < 38 ? -2.5 : 0)) * MM)
    insideOf(body, [0, 0], found).forEach((r, n) => expect(Math.abs(r / MM - oval((n / rays) * 2 * Math.PI, rim)), `ray ${n}`).toBeLessThan(0.9))
  })

  it('are found where they are when they sit further down the nose or are bent less', async () => {
    const { input, front } = await wearing({ aside: 0.6, front: { shift: 1 * MM, bend: 0.6, depth: 34 * MM } })
    const found = traceGlasses(input)!
    // a shift, a bend and a distance can stand for each other a little, the place on the sheet can not
    for (const u of [-55, -30, 0, 30, 55]) {
      const [p, q] = [found.front, front].map((f) => ({ x: f.shift + u * MM, z: f.depth - (u * MM) ** 2 / (2 * f.bend) }))
      const off = p.x - q.x - ((p.z - q.z) * input.towards[0]) / input.towards[2]
      expect(Math.abs(off) / MM).toBeLessThan(1.5)
    }
  })

  it('keep their shape when they lean more towards the cheeks than usual', { timeout: 90_000 }, async () => {
    const { input } = await wearing({ aside: -0.5, front: { tilt: 0.24 } })
    const found = traceGlasses(input)!
    expect(Math.abs(found.front.tilt - 0.24)).toBeLessThan(0.05)
    const outline = apart((u, v) => Math.max(found.frame(u, v), found.lens(u, v)), outlineAt)
    expect(outline.usual).toBeLessThan(0.8)
    expect(outline.most).toBeLessThan(2)
  })

  it('have arms that end behind the ears and never run through the head', async () => {
    const { input, at } = await wearing({ aside: 0.6 })
    const { arms } = traceGlasses(input)!
    expect(arms.l.seen).toBe(true)
    expect(arms.r.seen).toBe(false)
    for (const [side, arm] of [[1, arms.l], [-1, arms.r]] as const) {
      const [above, , below] = side > 0 ? input.ears.l : input.ears.r
      const tip = arm.path.at(-1)!
      expect(Math.hypot(tip[1] - below[1], tip[2] - below[2])).toBeLessThan(6 * MM)
      const over = arm.path.reduce((a, b) => (Math.abs(b[2] - above[2]) < Math.abs(a[2] - above[2]) ? b : a))
      expect(Math.abs(over[1] - above[1])).toBeLessThan(6 * MM)
      expect(side * over[0]).toBeGreaterThan(side * above[0])
      // beside the temple: a point of the skin a good way in front of the ear
      const temple = at(side > 0 ? 12161 : 5564)
      const beside = arm.path.reduce((a, b) => (Math.abs(b[2] - temple[2]) < Math.abs(a[2] - temple[2]) ? b : a))
      expect(side * beside[0]).toBeGreaterThan(side * temple[0] + MM)
      expect(arm.tall.every((h) => h > MM && h < 18 * MM)).toBe(true)
    }
    // the photo shows an arm of five millimetres
    expect(arms.l.tall[14] / MM).toBeCloseTo(5, -0.4)
  })

  it('are not made up when there are none', async () => {
    const { input } = await wearing()
    expect(traceGlasses({ ...input, shown: (_x, _y, out) => ((out.glasses = 0.02), (out.hair = 0)) })).toBeNull()
  })
})
