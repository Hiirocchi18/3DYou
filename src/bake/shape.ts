/** The resting shape of the clothes: folds that run on around the back, sleeves that stay slim. */
import { smoothstep } from '@/core/linalg'
import { ARM_L, ARM_R, edgesOfShell, isArm, isLeg, normalsOf, TRUNK } from '@/fit/shell'
import type { Back } from './back'
import type { ClothesBake } from './clothes'
import { blur, type Look } from './look'
import type { Fill } from './quilt'
import { cellAt } from './unroll'

/** Share of the folds of the visible side that the hidden one repeats, evened out: many steep ones look like dents. */
const FOREIGN = 0.4

/** Lets the folds run on around the back: what the photo does not show gets the relief of the places it copies. */
export function closed({ shell, unrolled, looks, outer }: ClothesBake, backs: Back[], fills: Fill[]): Float32Array {
  const edges = edgesOfShell(shell, outer)
  const smooth = taubin(outer, edges, 40)
  const normals = normalsOf(shell, smooth)
  const relief = Float32Array.from({ length: shell.count }, (_, v) => {
    let d = 0
    for (let c = 0; c < 3; c++) d += (outer[v * 3 + c] - smooth[v * 3 + c]) * normals[v * 3 + c]
    return Math.min(0.015, Math.max(-0.015, d))
  })
  const T = shell.triangles
  const maps = looks.map(({ roll }) =>
    roll.triangle.length
      ? Float32Array.from(roll.triangle, (t, i) => (t < 0 ? 0 : (1 - roll.b1[i] - roll.b2[i]) * relief[T[t * 3]] + roll.b1[i] * relief[T[t * 3 + 1]] + roll.b2[i] * relief[T[t * 3 + 2]]))
      : new Float32Array(0),
  )
  const seenMaps = looks.map((l) => blur(Float32Array.from(l.known), l.roll.columns, l.roll.rows, 2))
  const seen = new Float32Array(shell.count).fill(-1)
  let copied = new Float32Array(shell.count)
  for (let t = 0; t < shell.partOf.length; t++)
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]
      if (seen[v] >= 0) continue
      const part = shell.partOf[t]
      const { roll } = looks[part]
      const i = cellAt(roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      seen[v] = smoothstep(0.3, 0.7, seenMaps[part][i])
      const fill = fills[part]
      if (fill.share[i] < 0 || backs[part].label[i] < 0) continue
      const from = fill.other[i] ? fill.other[i] - 1 : part
      const at = (c: number, r: number) => maps[from][r * looks[from].roll.columns + c]
      copied[v] = FOREIGN * (at(fill.c1[i], fill.r1[i]) * fill.share[i] + (fill.share[i] < 1 ? at(fill.c2[i], fill.r2[i]) * (1 - fill.share[i]) : 0))
    }
  for (let round = 0; round < 40; round++) {
    const next = copied.slice()
    for (let v = 0; v < shell.count; v++) {
      let sum = 0
      for (let e = edges.start[v]; e < edges.start[v + 1]; e++) sum += copied[edges.list[e]]
      next[v] = 0.5 * copied[v] + (0.5 * sum) / (edges.start[v + 1] - edges.start[v])
    }
    copied = next
  }
  return outer.map((x, i) => {
    const v = (i / 3) | 0
    const s = Math.max(0, seen[v])
    return x * s + (smooth[i] + normals[i] * copied[v]) * (1 - s)
  })
}

/** How far sleeves and tights can stand off, in metres. */
const SLEEVE = 0.045
const CUFF = 0.02
const TIGHTS = 0.005
/** The same for trousers around the hips, and what is added per row down the legs. A hand in a pocket must not push out a ledge. */
const HIPS = 0.024
const WIDENS = 0.0007
/** Rows of a sleeve that are looked at together, and how much wider than the other sleeve one may be there. */
const RING = 10
const WIDER = 1.25
const LOOSE = 0.003

/**
 * Cloth that hangs from a bent elbow in the photo must not turn into a sack when the arm is straight, a bag beside the
 * forearm must not blow up its sleeve, and tights lie on the leg.
 */
export function slim({ shell, body, outer, looks, unrolled }: Pick<ClothesBake, 'shell' | 'body' | 'outer' | 'looks' | 'unrolled'>, backs: Back[], tights: number, bare: boolean[] = [false, false], trousers = -1, tops: ReadonlySet<number> = new Set()): Float32Array {
  const off = (v: number) => Math.hypot(outer[v * 3] - body[v * 3], outer[v * 3 + 1] - body[v * 3 + 1], outer[v * 3 + 2] - body[v * 3 + 2])
  const most = new Float32Array(shell.count).fill(Infinity)
  // both sleeves of a garment are cut alike, so the slimmer one tells how wide the other one may be
  const arms = [ARM_L, ARM_R].map((part) => ringsOf(looks[part], part, shell, unrolled, off))
  const share = new Float32Array(shell.count).fill(1)
  const shares = arms.map(({ all }, n) => {
    const { sure } = arms[1 - n]
    const at = (k: number) => sure[Math.min(sure.length - 1, Math.floor(((k + 0.5) / all.length) * sure.length))]
    const raw = all.map((own, k) => Math.min(1, (WIDER * at(k) + LOOSE) / Math.max(1e-4, own)))
    return raw.map((v, k) => (raw[Math.max(0, k - 1)] + 2 * v + raw[Math.min(raw.length - 1, k + 1)]) / 4)
  })
  for (let t = 0; t < shell.partOf.length; t++) {
    const part = shell.partOf[t]
    if (!isArm(part) && !(isLeg(part) && (tights >= 0 || trousers >= 0)) && !(part === TRUNK && trousers >= 0)) continue
    const { roll } = looks[part]
    if (!roll.rows) continue
    for (let k = 0; k < 3; k++) {
      const v = shell.triangles[t * 3 + k]
      const [c, r] = [unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1]]
      if (!isArm(part)) {
        if (trousers >= 0 && backs[part].label[cellAt(roll, c, r)] === trousers) most[v] = Math.min(most[v], HIPS + (part === TRUNK ? 0 : Math.max(0, r) * WIDENS))
        if (part !== TRUNK && backs[part].label[cellAt(roll, c, r)] === tights) most[v] = TIGHTS
        continue
      }
      const own = shares[part === ARM_L ? 0 : 1]
      const place = Math.min(own.length - 1, Math.max(0, r / RING - 0.5))
      const n = Math.floor(place)
      share[v] = own[n] + (own[Math.min(own.length - 1, n + 1)] - own[n]) * (place - n)
      // towards the hand a sleeve closes, unless both of them are seen to be wide there
      const both = Math.min(...arms.map(({ sure }) => sure[Math.min(sure.length - 1, Math.max(0, Math.floor(r / RING)))]))
      most[v] = SLEEVE - (SLEEVE - Math.max(CUFF, both === Infinity ? 0 : Math.min(SLEEVE, 1.4 * both))) * smoothstep(0.55, 0.85, r / roll.rows)
    }
  }
  if (bare[0] || bare[1]) hugEdges({ shell, looks, unrolled }, backs[TRUNK].label, bare, most)
  if (tops.size) {
    lieOnNeck({ shell, looks, unrolled, body }, backs[TRUNK].label, tops, most)
    closeCuffs({ shell, looks, unrolled }, backs, tops, most)
  }
  const out = outer.slice()
  for (let v = 0; v < shell.count; v++) {
    const l = off(v)
    if (most[v] === Infinity || l < 1e-5) continue
    const k = (share[v] * most[v] * Math.tanh(l / most[v])) / l
    for (let c = 0; c < 3; c++) out[v * 3 + c] = body[v * 3 + c] + (outer[v * 3 + c] - body[v * 3 + c]) * k
  }
  return out
}

/** How far the edges of a sleeveless top stand off, in metres, and how wide such an edge is, in cells. */
const EDGE = 0.003
const HUG = 14

/** Neckline and armholes of a sleeveless top lie on the skin: hair on the shoulders blows up what the photo measures there. */
function hugEdges({ shell, looks, unrolled }: Pick<ClothesBake, 'shell' | 'looks' | 'unrolled'>, label: Int8Array, bare: boolean[], most: Float32Array): void {
  const { roll } = looks[TRUNK]
  const { columns: W, rows: H, triangle } = roll
  const skin = blur(Float32Array.from(label, (l, i) => (triangle[i] < 0 || l < 0 ? 1 : 0)), W, H, HUG >> 1)
  // straps lie on the shoulder with their whole width
  let shoulder = 0
  while (shoulder < H >> 1 && !triangle.subarray(shoulder * W, (shoulder + 1) * W).some((t, c) => t < 0 && shoulder > 20 && triangle[(shoulder - 20) * W + c] >= 0)) shoulder++
  for (let t = 0; t < shell.partOf.length; t++) {
    if (shell.partOf[t] !== TRUNK) continue
    for (let k = 0; k < 3; k++) {
      const [c, r] = [unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1]]
      // the left arm of the person is on the right half
      if (r > H * 0.45 || !bare[((c % W) + W) % W >= W / 2 ? 0 : 1]) continue
      const near = Math.max(smoothstep(0.02, 0.45, skin[cellAt(roll, c, r)]), 1 - smoothstep(shoulder, shoulder + HUG, r))
      if (near > 0) most[shell.triangles[t * 3 + k]] = EDGE / near ** 2
    }
  }
}

/** How far cloth stands off at the neck and on the shoulders where nobody sees it, and at most where the photo shows it, in metres. */
const COLLAR = 0.004
const SHOULDER = 0.008
/** The same between the two, where the neck becomes the shoulder. */
const SLOPE = 0.012
const SHOWN = 0.02
/** Share of the trunk in which a neckline lies. */
const NECK = 0.35

/**
 * Cloth lies on the shoulders and around the neck, because it hangs from there. Hair on the shoulders blows up what the photo
 * measures, and then a jumper gets wings beside the neck. Only what the photo itself shows of a collar may stand.
 */
export function lieOnNeck({ shell, looks, unrolled, body }: Pick<ClothesBake, 'shell' | 'looks' | 'unrolled' | 'body'>, label: Int8Array, tops: ReadonlySet<number>, most: Float32Array): void {
  const { roll, known } = looks[TRUNK]
  const { columns: W, rows: H, triangle } = roll
  const skin = blur(Float32Array.from(label, (l, i) => (triangle[i] < 0 || !tops.has(l) ? 1 : 0)), W, H, HUG >> 1)
  // not beside the armholes: what stands off there goes on in the sleeve
  const around = blur(Float32Array.from(label, (l, i) => (triangle[i] >= 0 && !tops.has(l) ? 1 : 0)), W, H, 2 * HUG)
  const shown = blur(Float32Array.from(known, (k, i) => (k && tops.has(label[i]) ? 1 : 0)), W, H, 3)
  const normals = normalsOf(shell, body)
  for (let t = 0; t < shell.partOf.length; t++) {
    if (shell.partOf[t] !== TRUNK) continue
    for (let k = 0; k < 3; k++) {
      const [c, r] = [unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1]]
      const low = 1 - smoothstep(0.7 * NECK * H, NECK * H, r)
      if (!low) continue
      const v = shell.triangles[t * 3 + k]
      const i = cellAt(roll, c, r)
      const near = low * smoothstep(0.02, 0.45, skin[i])
      const above = low * smoothstep(0.35, 0.75, normals[v * 3 + 1])
      const beside = low * smoothstep(0.03, 0.25, around[i])
      const hidden = Math.min(near ? COLLAR / near ** 2 : Infinity, above ? SHOULDER / above ** 2 : Infinity, beside ? SLOPE / beside ** 2 : Infinity)
      if (hidden === Infinity) continue
      const seen = smoothstep(0.3, 0.8, shown[i])
      most[v] = Math.min(most[v], hidden + (Math.max(hidden, SHOWN) - hidden) * seen)
    }
  }
}

/** How far the end of a sleeve stands off, in metres. */
const END = 0.009

/** The end of a sleeve lies close around the arm unless the photo shows it wide open, or one looks into a dark pipe there. */
function closeCuffs({ shell, looks, unrolled }: Pick<ClothesBake, 'shell' | 'looks' | 'unrolled'>, backs: Back[], tops: ReadonlySet<number>, most: Float32Array): void {
  const maps = [ARM_L, ARM_R].map((part) => {
    const { roll: { columns: W, rows: H, triangle }, known } = looks[part]
    if (known.length < 2) return null
    const { label } = backs[part]
    const there = blur(Float32Array.from(triangle, (t) => (t < 0 ? 0 : 1)), W, H, HUG >> 1)
    const skin = blur(Float32Array.from(label, (l, i) => (triangle[i] >= 0 && !tops.has(l) ? 1 : 0)), W, H, HUG >> 1).map((v, i) => v / Math.max(1e-3, there[i]))
    return { skin, shown: blur(Float32Array.from(known, (k, i) => (k && tops.has(label[i]) ? 1 : 0)), W, H, 3) }
  })
  for (let t = 0; t < shell.partOf.length; t++) {
    const part = shell.partOf[t]
    const map = isArm(part) ? maps[part === ARM_L ? 0 : 1] : null
    if (!map) continue
    for (let k = 0; k < 3; k++) {
      const v = shell.triangles[t * 3 + k]
      const i = cellAt(looks[part].roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      const near = smoothstep(0.02, 0.45, map.skin[i])
      if (!near) continue
      const hidden = END / near ** 2
      most[v] = Math.min(most[v], hidden + (Math.max(hidden, SHOWN) - hidden) * smoothstep(0.3, 0.8, map.shown[i]))
    }
  }
}

/** How far a sleeve stands off per ring of rows, everywhere and only as far as the photo shows it, with gaps filled. */
function ringsOf({ roll, known, label }: Look, part: number, { triangles, partOf }: Pick<ClothesBake['shell'], 'triangles' | 'partOf'>, { corners }: Pick<ClothesBake['unrolled'], 'corners'>, off: (v: number) => number): { all: number[]; sure: number[] } {
  const count = Math.max(1, Math.ceil(roll.rows / RING))
  const lists: number[][] = Array.from({ length: count }, () => [])
  for (let t = 0; t < partOf.length; t++) if (partOf[t] === part) for (let k = 0; k < 3; k++) lists[Math.min(count - 1, Math.max(0, Math.floor(corners[(t * 3 + k) * 2 + 1] / RING)))].push(off(triangles[t * 3 + k]))
  const all = lists.map((list) => (list.length ? list.sort((a, b) => a - b)[list.length >> 1] : 0))
  const rings = lists.map((list, n) => {
    let [cloth, seen] = [0, 0]
    for (let i = n * RING * roll.columns; i < Math.min(known.length, (n + 1) * RING * roll.columns); i++) {
      if (!known[i]) continue
      seen++
      if (label[i] >= 0) cloth++
    }
    // a fifth of the ring shows whether it is dressed
    const sure = list.length > 0 && cloth > 0.8 * seen && cloth > 0.2 * RING * roll.columns
    return sure ? all[n] : Infinity
  })
  // gaps and ends follow from what lies beside them
  const sure = rings.map((w, n) => {
    if (w < Infinity) return w
    const [above, below] = [rings.slice(0, n).reverse(), rings.slice(n + 1)].map((list) => list.find((v) => v < Infinity) ?? Infinity)
    return above === Infinity ? below : below === Infinity ? above : Math.max(above, below)
  })
  return { all, sure }
}

/** Smoothing that keeps the volume. */
function taubin(points: Float32Array, { start, list }: { start: ArrayLike<number>; list: ArrayLike<number> }, rounds: number): Float32Array {
  let now = points.slice()
  let next = points.slice()
  for (let round = 0; round < rounds * 2; round++) {
    const amount = round % 2 ? -0.62 : 0.6
    for (let v = 0; v < points.length / 3; v++) {
      const count = start[v + 1] - start[v]
      if (!count) continue
      let x = 0
      let y = 0
      let z = 0
      for (let e = start[v]; e < start[v + 1]; e++) {
        const o = list[e] * 3
        x += now[o]
        y += now[o + 1]
        z += now[o + 2]
      }
      next[v * 3] = now[v * 3] + amount * (x / count - now[v * 3])
      next[v * 3 + 1] = now[v * 3 + 1] + amount * (y / count - now[v * 3 + 1])
      next[v * 3 + 2] = now[v * 3 + 2] + amount * (z / count - now[v * 3 + 2])
    }
    ;[now, next] = [next, now]
  }
  return now
}

