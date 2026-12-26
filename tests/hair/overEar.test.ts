import { describe, expect, it } from 'vitest'
import { earsOf, overEars } from '@/hair/overEar'
import { SKIN_VERTS } from '@/body/BodyModel'
import { MARK } from '@/hair/scalp'
import { POINTS } from '@/hair/strands'
import { bed, scalp } from './setup'

const ears = earsOf(scalp, bed.rest)
/** The outermost point of the left ear. */
let rim = 0
scalp.ears.forEach((own, v) => { if (own && v < SKIN_VERTS && bed.rest[v * 3] > (rim ? bed.rest[rim * 3] : 0)) rim = v })
const at = [0, 1, 2].map((c) => bed.rest[rim * 3 + c])

/** A strand that hangs straight down past the ear, `out` metres from the middle of the head. */
function strand(out: number): Float32Array {
  const p = new Float32Array(POINTS * 3)
  for (let i = 0; i < POINTS; i++) p.set([out, at[1] + 0.09 - (0.2 * i) / (POINTS - 1), at[2]], i * 3)
  return p
}

describe('hair over an ear', () => {
  const widest = at[0]

  it('lies on its rim', () => {
    expect(ears).toHaveLength(2)
    const p = strand(widest - 0.0005)
    overEars(p, ears)
    let most = 0
    for (let i = 0; i < POINTS; i++) most = Math.max(most, Math.abs(p[i * 3]))
    expect(most).toBeGreaterThan(widest)
    // the root stays where it grows
    expect(Math.abs(p[0])).toBeCloseTo(widest - 0.0005, 6)
  })

  it('stays behind it where it is behind it', () => {
    const p = strand(Math.abs(bed.rest[MARK.wide * 3]) - 0.01)
    const before = p.slice()
    overEars(p, ears)
    expect([...p]).toEqual([...before])
  })
})
