/** The upper edge of a collar is a line around the neck. Hair, a chin or the end of what the photo shows leave shards on it. */
import { TRUNK } from '@/fit/shell'
import type { Back } from './back'
import { piecesOf } from './borders'
import type { Look } from './look'

/** Columns to both sides that a rise of the edge has to be wide to belong to the collar: narrower ones are shards. */
const SHARD = 11
/** Rows from the top in which the edge is looked for. */
const NECK = 90
/** Steepest rise of a collar, in rows per column. The front of an open one is steeper. */
const EVEN = 3

/** The upper edge (first row per column, -1 for none) without its shards, evened out. */
export function collarLine(edge: ArrayLike<number>): Float32Array {
  const W = edge.length
  const wide = (values: ArrayLike<number>, pick: (a: number, b: number) => number) =>
    Float32Array.from(values, (v, c) => {
      if (edge[c] < 0) return -1
      let best = v
      for (let d = -SHARD; d <= SHARD; d++) {
        const o = (c + d + W) % W
        if (edge[o] >= 0) best = pick(best, values[o])
      }
      return best
    })
  // rows count downwards: first the lowest place nearby, then the highest of those
  const open = wide(wide(edge, Math.max), Math.min)
  return open.map((v, c) => {
    if (v < 0) return -1
    let [sum, n] = [0, 0]
    for (let d = -EVEN; d <= EVEN; d++) {
      const o = open[(c + d + W) % W]
      if (o < 0) continue
      sum += o
      n++
    }
    return Math.max(edge[c], sum / n)
  })
}

/** Columns to both sides from which a collar goes on over a place that nobody sees. */
const GOES_ON = 30

/**
 * Hair hides a part of the collar. Where the edge would dip there between two higher parts, the seen one would stand beside the
 * neck like a spike. The edge without such dips: the row up to which each column has to be filled, or its own.
 */
export function withoutDips(edge: ArrayLike<number>, skin: (row: number, column: number) => boolean, reach = GOES_ON): Int16Array {
  const W = edge.length
  const highest = (c: number, step: number) => {
    let best = Infinity
    for (let d = 0; d <= reach; d++) {
      const e = edge[(c + d * step + W) % W]
      if (e >= 0) best = Math.min(best, e)
    }
    return best
  }
  return Int16Array.from({ length: W }, (_, c) => {
    if (edge[c] < 0) return -1
    const line = Math.max(highest(c, -1), highest(c, 1))
    for (let r = line; r < edge[c]; r++) if (skin(r, c)) return edge[c]
    return Math.min(line, edge[c])
  })
}

/** Fewest cells of skin at the neck that tell its usual brightness, and the share of that below which it lies in the dark of a collar. */
const BARE = 200
const DEEP = 0.25
/** Largest spot in that dark, as a share of the skin that is lit. */
const SPOT = 0.25

/**
 * The dark between a neck and a collar that stands around it looks like skin to the networks. The photo does not show what is
 * there, so it says nothing about where the collar ends. Changes `known` and `firm`.
 */
export function withoutDeepShade({ roll: { columns: W, rows: H }, known, firm, own }: Pick<Look, 'roll' | 'known' | 'firm' | 'own'>, label: Int8Array): void {
  const bright = (i: number) => 0.21 * own[i * 3] + 0.72 * own[i * 3 + 1] + 0.07 * own[i * 3 + 2]
  const skin: number[] = []
  for (let i = 0; i < W * NECK && i < known.length; i++) if (known[i] && label[i] < 0) skin.push(i)
  if (skin.length < BARE) return
  const usual = skin.map(bright).sort((a, b) => a - b)[Math.floor(skin.length * 0.6)]
  const dark = skin.filter((i) => bright(i) < DEEP * usual)
  if (!dark.length) return
  for (const i of dark) known[i] = firm[i] = 0
  // spots in it that are a little lighter are no more than that
  const left = Uint8Array.from(known, (k, i) => (k && i < W * NECK && label[i] < 0 ? 1 : 0))
  const { areas } = piecesOf(left, label, W, H)
  const most = Math.max(0, ...areas.map(({ cells }) => cells.length))
  for (const { cells } of areas) {
    if (cells.length > SPOT * most || cells.map(bright).sort((a, b) => a - b)[cells.length >> 1] > 2 * DEEP * usual) continue
    for (const i of cells) known[i] = firm[i] = 0
  }
}

/** Rows below the edge of a collar in which the photo has to show it. */
const RIM = 8

/** Where a hand, hair or the dark hides one side of a collar, the other side tells how high it reaches. The upper edge (row per column) with such places raised. */
export function likeOtherSide(edge: ArrayLike<number>, skin: (row: number, column: number) => boolean, seen: (column: number) => boolean): Int16Array {
  const W = edge.length
  return Int16Array.from({ length: W }, (_, c) => {
    const other = W - 1 - c
    if (edge[c] < 0 || edge[other] < 0 || edge[other] >= edge[c] || !seen(other)) return edge[c]
    for (let r = edge[other]; r < edge[c]; r++) if (skin(r, c)) return edge[c]
    return edge[other]
  })
}

/** Cells by which cloth with sleeves goes over the top of a shoulder at least, and its steepest rise from there to the neck, in rows per column. */
const SHOULDER = 16
const RISE = 0.8

/**
 * A top with sleeves hangs on both shoulders. Where hair hides one of them, the opening of the front may not run into the armhole:
 * a slit would divide the back from the front there. The highest row for each column that such a top has to reach, from the rows
 * at which the armholes begin (-1 for columns without one).
 */
export function overShoulders(armhole: ArrayLike<number>): Float32Array {
  const W = armhole.length
  const line = new Float32Array(W).fill(Infinity)
  for (let c = 0; c < W; c++) {
    if (armhole[c] < 0) continue
    const top = armhole[c] - SHOULDER
    for (let d = -W >> 2; d <= W >> 2; d++) {
      const o = (c + d + W) % W
      line[o] = Math.min(line[o], top + RISE * Math.abs(d))
    }
  }
  return line
}

/** Columns to both sides over which an edge that nobody sees is evened out, and how often. */
const QUIET = 7
const TIMES = 3

/** An edge (row per column, -1 for none) that is evened out where it is not `seen`. */
export function quietEdge(edge: ArrayLike<number>, seen: (column: number) => boolean): Float32Array {
  const W = edge.length
  let line = Float32Array.from(edge)
  for (let round = 0; round < TIMES; round++)
    line = line.map((v, c) => {
      if (v < 0 || seen(c)) return v
      let [sum, n] = [0, 0]
      for (let d = -QUIET; d <= QUIET; d++) {
        const o = line[(c + d + W) % W]
        if (o < 0) continue
        sum += o
        n++
      }
      return sum / n
    })
  return line
}

/** Share of the usual brightness of a cloth below which it lies in the dark between strands of hair, and the most cells of such a place. */
const DARK = 0.15
const GAP = 900
/** Largest share of dark cells in cloth that has none of its own, and cells around a dark place that are dimmed by it. */
const DARKEST = 0.08
const DIMMED = 6

/**
 * Between strands of hair the photo shows the shoulder of light cloth almost black. That there is cloth is right, its colour is
 * not: it gets the usual one. Changes `known`, `firm` and `tone`.
 */
export function withoutDarkGaps({ roll: { columns: W, rows: H }, known, firm, own }: Pick<Look, 'roll' | 'known' | 'firm' | 'own'>, { label, tone }: Pick<Back, 'label' | 'tone'>, tops: ReadonlySet<number>): void {
  const bright = (of: Float32Array, i: number) => 0.21 * of[i * 3] + 0.72 * of[i * 3 + 1] + 0.07 * of[i * 3 + 2]
  for (const g of tops) {
    const cloth: number[] = []
    for (let i = 0; i < known.length; i++) if (known[i] && label[i] === g) cloth.push(i)
    if (cloth.length < 1000) continue
    const middle = (value: (i: number) => number) => cloth.map(value).sort((a, b) => a - b)[cloth.length >> 1]
    const least = DARK * middle((i) => bright(own, i))
    if (cloth.filter((i) => bright(own, i) < least).length > DARKEST * cloth.length) continue
    const usual = [0, 1, 2].map((k) => middle((i) => own[i * 3 + k]))
    const seen = new Uint8Array(W * Math.min(H, NECK))
    const dark = (i: number) => i >= 0 && i < seen.length && !seen[i] && known[i] > 0 && label[i] === g && bright(own, i) < least
    for (let start = 0; start < seen.length; start++) {
      if (!dark(start)) continue
      const gap = [start]
      seen[start] = 1
      let [open, beside] = [0, 0]
      for (let q = 0; q < gap.length; q++) {
        const c = gap[q] % W
        const row = gap[q] - c
        for (const j of [row + ((c + 1) % W), row + ((c + W - 1) % W), gap[q] - W, gap[q] + W]) {
          if (j < 0 || j >= known.length || seen[j]) continue
          if (!known[j]) open++
          else if (!dark(j)) beside++
          if (!dark(j)) continue
          seen[j] = 1
          gap.push(j)
        }
      }
      // a print lies amid the cloth, and a band around the opening between cloth and skin
      if (open < 0.7 * beside || gap.length > GAP) continue
      for (const i of gap)
        for (let dr = -DIMMED; dr <= DIMMED; dr++)
          for (let dc = -DIMMED; dc <= DIMMED; dc++) {
            const r = Math.floor(i / W) + dr
            const j = r * W + (((i % W) + dc + W) % W)
            if (r < 0 || r >= H || label[j] !== g || (known[j] && bright(own, j) > 2 * least)) continue
            known[j] = firm[j] = 0
            tone.set(usual, j * 3)
          }
    }
  }
}

/** Cuts the shards off the upper edge of tops with sleeves, and fills dips that the photo does not show. Changes all of them. */
export function evenCollar(look: Pick<Look, 'roll' | 'known' | 'firm' | 'own'>, back: Pick<Back, 'label' | 'tone'>, tops: ReadonlySet<number>): void {
  const { roll: { part, columns: W, rows: H, triangle }, known, firm } = look
  const { label, tone } = back
  if (part !== TRUNK || H <= NECK) return
  withoutDarkGaps(look, back, tops)
  withoutDeepShade(look, label)
  const edgeOf = () =>
    Int16Array.from({ length: W }, (_, c) => {
      for (let r = 0; r < NECK; r++) if (tops.has(label[r * W + c])) return r
      return -1
    })
  const edge = edgeOf()
  collarLine(edge).forEach((line, c) => {
    if (line < 0) return
    for (let r = edge[c]; r < line; r++) {
      const i = r * W + c
      if (!tops.has(label[i])) continue
      label[i] = -1
      known[i] = firm[i] = 0
    }
  })
  const skin = (r: number, c: number) => known[r * W + c] > 0 && label[r * W + c] < 0
  const bright = (i: number) => 0.21 * tone[i * 3] + 0.72 * tone[i * 3 + 1] + 0.07 * tone[i * 3 + 2]
  const fill = (lines: ArrayLike<number>, calm: ArrayLike<number>, asOtherSide = false) => {
    const mirrored = new Map<number, number[]>()
    for (let c = 0; c < W; c++) {
      if (calm[c] < 0 || lines[c] < 0) continue
      let from = calm[c]
      while (from < H - 1 && (triangle[from * W + c] < 0 || !tops.has(label[from * W + c]))) from++
      const like = from * W + c
      for (let r = calm[c] - 1; r >= Math.max(0, Math.ceil(lines[c])) && !skin(r, c); r--) {
        const i = r * W + c
        if (triangle[i] < 0) continue
        label[i] = label[like]
        known[i] = firm[i] = 0
        for (let k = 0; k < 3; k++) tone[i * 3 + k] = tone[like * 3 + k]
        if (!asOtherSide || label[r * W + W - 1 - c] !== label[like]) continue
        const cells = mirrored.get(label[like])
        if (cells) cells.push(i)
        else mirrored.set(label[like], [i])
      }
    }
    // in the usual colour of the cloth over there: an earring or a fold in the light is not worn twice
    for (const cells of mirrored.values()) {
      const over = cells.map((i) => i + W - 1 - 2 * (i % W)).sort((a, b) => bright(a) - bright(b))
      const usual = tone.slice(over[over.length >> 1] * 3, over[over.length >> 1] * 3 + 3)
      for (const i of cells) tone.set(usual, i * 3)
    }
  }
  const calm = edgeOf()
  fill(withoutDips(calm, skin), calm)
  const sides = edgeOf()
  const shown = (c: number) => Array.from({ length: RIM }, (_, d) => (sides[c] + d) * W + c).some((i) => known[i] > 0)
  fill(likeOtherSide(sides, skin, shown), sides, true)
  const raised = edgeOf()
  fill(withoutDips(raised, skin, 2 * GOES_ON), raised)
  // below the neck, whose cells have no surface either
  const armhole = Int16Array.from({ length: W }, (_, c) => {
    let r = 0
    while (r < H && triangle[r * W + c] < 0) r++
    while (r < H && triangle[r * W + c] >= 0) r++
    return r < NECK ? r : -1
  })
  fill(overShoulders(armhole), edgeOf().map((e, c) => (armhole[c] >= 0 && (e < 0 || e > armhole[c]) ? armhole[c] : e)))
  // where nobody sees it, it runs calmly from one seen part to the next
  const last = edgeOf()
  const quiet = quietEdge(last, (c) => known[last[c] * W + c] > 0)
  fill(quiet, last)
  quiet.forEach((line, c) => {
    if (last[c] < 0) return
    for (let r = last[c]; r < Math.floor(line) && !known[r * W + c]; r++) label[r * W + c] = -1
  })
}
