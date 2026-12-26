/**
 * A photo that ends above the hips does not show where a top ends. Left alone it would go on to the ragged border between
 * trunk and legs. It gets a level hem at the hip instead, below which plain trousers begin.
 */
import { smoothstep } from '@/core/linalg'
import { LEG_L, LEG_R, type Shell } from '@/fit/shell'
import type { Back } from './back'
import type { Look } from './look'
import { cellAt, type Roll, type Unrolled } from './unroll'

/** Cells of the legs that the photo has to show for its own hem to count. */
const SHOWN = 300
/** Rows that the hem keeps to the end of the trunk, where a line can still be cut into it. */
const ABOVE = 9

type Rolled = { look: Pick<Look, 'roll' | 'known' | 'firm'>; back: Pick<Back, 'label' | 'tone'> }

/** Ends the garments `tops` at one height around the hip. Returns whether the photo was cut off. */
export function hemAtHip({ look: { roll, known, firm }, back: { label } }: Rolled, legs: Rolled[], tops: ReadonlySet<number>): boolean {
  let shown = 0
  for (const { look } of legs) for (const k of look.known) shown += k
  const { columns: W, rows: H, triangle } = roll
  if (shown > SHOWN || !tops.size) return false
  // the legs begin highest at the sides, and there the hem has to pass
  let end = H - 1
  for (let c = 0; c < W; c++) {
    let last = H - 1
    while (last > 0 && triangle[last * W + c] < 0) last--
    if (last > H >> 1) end = Math.min(end, last)
  }
  for (let i = (end - ABOVE) * W; i < W * H; i++) {
    if (!tops.has(label[i])) continue
    label[i] = -1
    known[i] = firm[i] = 0
  }
  for (const { look, back } of legs)
    back.label.forEach((l, i) => {
      if (!tops.has(l)) return
      back.label[i] = -1
      look.known[i] = look.firm[i] = 0
    })
  return true
}

/** The waistband of trousers ends 17 to 21 centimetres above the crotch. A hem lower than this covers it. */
const BELOW_WAIST = 0.15
/** Layers from here on lie over the trousers and skirts of the wardrobe (18) and below its jackets (42). */
const OVER = 20

/**
 * Whether a top hangs down over whatever is worn on the legs, as jumpers do, and is not tucked in. `heights` are those of the cells
 * of the trunk at rest.
 */
export function hangsOver({ roll: { columns: W, rows: H }, label }: { roll: Pick<Roll, 'columns' | 'rows'>; label: ArrayLike<number> }, garment: number, heights: ArrayLike<number>, crotch: number): boolean {
  const ends: number[] = []
  for (let c = 0; c < W; c++) {
    let r = H - 1
    while (r >= 0 && label[r * W + c] !== garment) r--
    if (r >= 0) ends.push(heights[r * W + c])
  }
  // a shirt in an open jacket shows in the middle only
  return ends.length > 0.08 * W && ends.sort((a, b) => a - b)[ends.length >> 1] < crotch + BELOW_WAIST
}

/** The layers in which garments of the photo are worn. `hanging` are those tops that hang over trousers, and whatever lies over them follows. */
export function layersOf(garments: readonly { slot: string; layer: number }[], hanging: ReadonlySet<number>): number[] {
  return garments.map(({ slot, layer }) => layer + ((slot === 'top' || slot === 'dress' || slot === 'outer') && [...hanging].some((g) => garments[g].layer <= layer) ? OVER : 0))
}

/** Rows above the end of a leg at which plain trousers end, and those over which they begin on the trunk. */
const ANKLE = 14
const BELT = 60

/**
 * Trousers of which the photo shows no more than the waist go on down the legs, or they would end like torn shorts. `tone` is
 * their usual colour, linear.
 */
export function longLegs(trunk: Rolled, legs: Rolled[], trousers: number, tone: number[]): void {
  const { roll: { columns: W, rows: H }, known } = trunk.look
  let shown = 0
  for (const { look } of legs) for (const k of look.known) shown += k
  let waist = 0
  for (let i = Math.max(0, H - BELT) * W; i < W * H; i++) if (trunk.back.label[i] === trousers && known[i]) waist++
  if (shown > SHOWN || waist < SHOWN) return
  // below the hem of the top nothing stays open
  for (let i = Math.max(0, H - BELT) * W; i < W * H; i++) {
    if (trunk.back.label[i] !== -1 || known[i]) continue
    trunk.back.label[i] = trousers
    trunk.back.tone.set(tone, i * 3)
  }
  for (const { look: { roll }, back } of legs)
    for (let i = 0; i < roll.columns * (roll.rows - ANKLE); i++) {
      if (roll.triangle[i] < 0 || back.label[i] >= 0) continue
      back.label[i] = trousers
      back.tone.set(tone, i * 3)
    }
}

/** Rows over which the shape in the photo becomes the plain one, and those that tell how wide the leg is there. */
const TURN = 45
const RING = 24
/** Radius of a hem in metres: at most, and against the thigh and the ankle. */
const HEM = 0.082
const TAPER = 0.62
/** Least distance of a plain leg from the body, in metres. */
const AIR = 0.009
/** How much further than usual from its middle a leg may reach in the last rows that the photo shows: its edge drags the outline away. */
const BULGE = 1.22

interface Leg {
  shell: Pick<Shell, 'triangles' | 'partOf'>
  unrolled: Pick<Unrolled, 'corners'>
  looks: Pick<Look, 'roll' | 'y'>[]
  /** The smooth body and the cloth around it, at rest. */
  body: Float32Array
  outer: Float32Array
}

/** First row from which on more than half of every ring lies below the end of the picture, or -1. */
export function endsAt({ roll: { columns: W, rows: H, triangle }, y }: Pick<Look, 'roll' | 'y'>, bottom: number): number {
  let first = -1
  for (let r = H - 1; r >= 0; r--) {
    let [all, out] = [0, 0]
    for (let i = r * W; i < (r + 1) * W; i++) {
      if (triangle[i] < 0) continue
      all++
      if (y[i] >= bottom) out++
    }
    if (all && out <= all / 2) break
    first = r
  }
  return first
}

/**
 * What no photo shows of the trousers is the plainest leg there is: a straight tube from the width at the end of the
 * picture to the hem. The outline that was measured there says nothing about it. `bottom` is the last row of the picture and
 * `trousers` tells for a cell of a leg whether they are worn there.
 */
export function plainLegs({ shell: { triangles: T, partOf }, unrolled: { corners }, looks, body, outer }: Leg, bottom: number, trousers: (part: number, cell: number) => boolean): Float32Array {
  const out = outer.slice()
  for (const part of [LEG_L, LEG_R]) {
    const { roll } = looks[part]
    const first = roll.rows > 60 ? endsAt(looks[part], bottom) : -1
    if (first < 0 || first > roll.rows - TURN) continue
    const row = new Map<number, number>()
    for (let t = 0; t < partOf.length; t++)
      if (partOf[t] === part)
        for (let k = 0; k < 3; k++) {
          const o = (t * 3 + k) * 2
          if (trousers(part, cellAt(roll, corners[o], corners[o + 1]))) row.set(T[t * 3 + k], corners[o + 1])
        }
    const ring = (from: number, to: number) => {
      let [x, z, y, n, wide, thin] = [0, 0, 0, 0, 0, 0]
      for (const [v, r] of row) {
        if (r < from || r > to) continue
        x += body[v * 3]
        y += body[v * 3 + 1]
        z += body[v * 3 + 2]
        n++
      }
      if (n < 8) return null
      ;[x, y, z] = [x / n, y / n, z / n]
      for (const [v, r] of row) {
        if (r < from || r > to) continue
        wide += Math.hypot(outer[v * 3] - x, outer[v * 3 + 2] - z) / n
        thin += Math.hypot(body[v * 3] - x, body[v * 3 + 2] - z) / n
      }
      return { x, y, z, wide, thin }
    }
    const last = [...row.values()].reduce((a, b) => Math.max(a, b), 0)
    const top = Math.max(0, first - RING)
    const [edge, above, ankle] = [ring(top, top + RING), ring(top - 2 * TURN, top - 2 * TURN + RING), ring(last - RING, last)]
    const thigh = edge && { ...edge, wide: Math.min(edge.wide, above?.wide ?? edge.wide) }
    if (!thigh || !ankle || thigh.y - ankle.y < 0.1) continue
    const hem = Math.min(HEM, Math.max(TAPER * thigh.wide, ankle.thin + 0.018))
    // a slim leg gets wider towards the hem only as far as the ankle needs it
    const start = Math.max(thigh.wide, thigh.thin + AIR)
    for (const [v, r] of row) {
      const near = smoothstep(first - 3 * TURN, first - 2 * TURN, r)
      const slant = above ? Math.min(1, Math.max(0, (thigh.y - body[v * 3 + 1]) / Math.min(-0.01, thigh.y - above.y))) : 0
      const [ax, az] = above ? [thigh.x + (above.x - thigh.x) * slant, thigh.z + (above.z - thigh.z) * slant] : [thigh.x, thigh.z]
      const far = Math.hypot(out[v * 3] - ax, out[v * 3 + 2] - az)
      const most = BULGE * thigh.wide * (1 + 0.15 * slant)
      if (near > 0 && far > most) {
        const back = 1 + near * (most / far - 1)
        out[v * 3] = ax + (out[v * 3] - ax) * back
        out[v * 3 + 2] = az + (out[v * 3 + 2] - az) * back
      }
      const share = smoothstep(first - TURN, first + TURN / 2, r)
      if (share <= 0) continue
      const s = Math.min(1, Math.max(0, (thigh.y - body[v * 3 + 1]) / (thigh.y - ankle.y)))
      const [x, z] = [thigh.x + (ankle.x - thigh.x) * s, thigh.z + (ankle.z - thigh.z) * s]
      const [dx, dz] = [body[v * 3] - x, body[v * 3 + 2] - z]
      const skin = Math.hypot(dx, dz)
      if (skin < 1e-4) continue
      const [plain, least] = [start + (hem - start) * s, skin + AIR]
      // the larger of the two without a crease where they meet
      const wide = (plain + least + Math.hypot(plain - least, 0.006)) / 2
      out[v * 3] += share * (x + (dx / skin) * wide - out[v * 3])
      out[v * 3 + 1] += share * (body[v * 3 + 1] - out[v * 3 + 1])
      out[v * 3 + 2] += share * (z + (dz / skin) * wide - out[v * 3 + 2])
    }
  }
  return out
}
