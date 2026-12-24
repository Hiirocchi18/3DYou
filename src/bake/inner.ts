/**
 * The shirt in an open jacket. A lamp can bleach half a jacket until it is as pale as a shirt, so brightness does not tell
 * them apart. The place does: a shirt shows in the middle of the chest, with a sharp border to the same jacket on both sides.
 */

/** Cells beyond the end of an area within which its neighbour begins. */
const BESIDE = 16
/** Share of the rows of an area in which the jacket has to show on each side, and in which the area lies in the middle. */
const FLANKED = 0.4
const CENTRED = 0.6
/** Cells of the smallest area that counts. */
const LEAST = 150

/** What the trunk is divided into: the number of the area per cell, 0 for none, and what is known about pairs of areas. */
export interface Areas {
  ids: ArrayLike<number>
  size: ArrayLike<number>
  /** Whether two areas are the same cloth in other light. */
  same: (a: number, b: number) => boolean
  /** Whether the first area is brighter than the second and sharply bordered by it. */
  stands: (a: number, b: number) => boolean
  /** Whether an area may be more of the shirt that the second one shows. */
  like?: (a: number, b: number) => boolean
}

/** Numbers of the areas that show what is worn under an open jacket. */
export function innerAreas({ ids, size, same, stands, like }: Areas, W: number): Set<number> {
  const rows = new Map<number, { count: number; centred: number; left: Map<number, number>; right: Map<number, number> }>()
  const H = ids.length / W
  for (let r = 0; r < H; r++) {
    const ends = new Map<number, [number, number]>()
    // the seam of the roll is at the back, so a row can be read from end to end
    for (let c = 0; c < W; c++) {
      const a = ids[r * W + c]
      if (!a || size[a] < LEAST) continue
      const end = ends.get(a)
      if (end) end[1] = c
      else ends.set(a, [c, c])
    }
    for (const [a, [from, to]] of ends) {
      let own = rows.get(a)
      if (!own) rows.set(a, (own = { count: 0, centred: 0, left: new Map(), right: new Map() }))
      own.count++
      if (from <= W / 2 && to >= W / 2) own.centred++
      for (const [c, way, list] of [[from, -1, own.left], [to, 1, own.right]] as const)
        for (let d = 1; d <= BESIDE; d++) {
          const b = ids[r * W + Math.min(W - 1, Math.max(0, c + way * d))]
          if (!b || b === a || size[b] < LEAST) continue
          list.set(b, (list.get(b) ?? 0) + 1)
          break
        }
    }
  }
  const out = new Set<number>()
  const middle: number[] = []
  for (const [a, { count, centred, left, right }] of rows) {
    if (centred < CENTRED * count) continue
    const flanks = [left, right].map((list) => {
      const good = [...list].filter(([b]) => stands(a, b)).sort((x, y) => y[1] - x[1])
      return good.reduce((sum, [, n]) => sum + n, 0) >= FLANKED * count ? good.map(([b]) => b) : []
    })
    if (flanks[0].some((b) => flanks[1].some((c) => b === c || same(b, c)))) out.add(a)
    else middle.push(a)
  }
  // an arm across the chest cuts off a piece of the shirt, and a lamp may bleach the jacket on one side of that
  for (const a of middle) if ([...out].some((b) => like?.(a, b))) out.add(a)
  return out
}
