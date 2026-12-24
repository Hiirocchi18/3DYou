import { describe, expect, it } from 'vitest'
import { newAvatar } from '@/avatar/spec'
import { garmentName } from '@/export/collect'
import { bakeClip } from '@/export/motion'
import { BAREFOOT } from '@/fit/shoeStance'
import { BODIES, model, serveAssets } from '../motion/setup'

serveAssets()

/** Mean height of the hips in a baked movement, in metres. */
async function hips(id: string, raise: number) {
  const { rig, positions } = Object.values(BODIES)[0]
  const stance = raise ? { raise: { l: raise, r: raise }, depth: 0.01 } : BAREFOOT
  const still = { hip: [0, 0, 0] as [number, number, number], q: [] }
  const clip = await bakeClip(id, { rig, model, positions, spec: newAvatar(), stance }, still)
  if (!clip?.hip) throw new Error('No movement')
  return { hip: clip.hip.filter((_, i) => i % 3 === 1).reduce((a, b) => a + b, 0) / clip.times.length, turns: clip.turns }
}

describe('movements in a file', () => {
  it.each(['idle', 'walk', 'pose-relaxed'])('stand in high heels as on the stage: %s', async (id) => {
    const flat = await hips(id, 0)
    const high = await hips(id, 0.5)
    expect(high.hip - flat.hip).toBeGreaterThan(0.015)
    expect(high.turns.length).toBe(flat.turns.length)
  })
})

describe('names in a file', () => {
  it('are words people know, each used once', () => {
    expect(garmentName('photo:shoes main', new Set())).toBe('Shoes')
    expect(garmentName('straight-jeans main', new Set(['Skin']))).toBe('Straight jeans')
    expect(garmentName('photo:top', new Set(['Top', 'Top 2']))).toBe('Top 3')
    expect(garmentName('hoodie cord', new Set())).toBe('Hoodie cord')
  })
})
