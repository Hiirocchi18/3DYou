import { describe, expect, it } from 'vitest'
import { BONE, restPose, solvePose } from '@/body/skeleton'
import { partOf, photoPart } from '@/studio/photoParts'
import { body } from '../motion/setup'

describe('parts of the photo', () => {
  const { rig } = body()
  const pose = restPose(rig)
  const scan = { pose, photo: { width: 600, height: 900 }, camera: { width: 1200, height: 1800, focal: 3000, cx: 600, cy: 900, position: [0, 0.9, 3.5] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number] } }
  it('lie from top to bottom as on the person, inside the photo', () => {
    const middle = (part: Parameters<typeof photoPart>[2]) => {
      const s = photoPart(scan, rig, part)!
      expect(s.x).toBeGreaterThanOrEqual(0)
      expect(s.y).toBeGreaterThanOrEqual(0)
      expect(s.x + s.size).toBeLessThanOrEqual(600)
      expect(s.y + s.size).toBeLessThanOrEqual(900)
      return s.y + s.size / 2
    }
    const order = [middle('hair'), middle('beard'), middle('top'), middle('bottom'), middle('shoes')]
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })
  it('sit where the camera saw the joint', () => {
    const s = photoPart(scan, rig, 'beard')!
    const [, y, z] = solvePose(rig, pose).p[BONE.head]
    expect(s.x + s.size / 2).toBeCloseTo(300, 0)
    expect(s.y + s.size / 2).toBeCloseTo((900 - ((y - 0.9) * 3000) / (3.5 - z)) / 2, 0)
  })
  it('show a watch and gloves where the hands are', () => {
    expect(partOf('photo:gloves', 'accessory')).toBe('gloves')
    expect(partOf('photo:top', 'top')).toBe('top')
    const at = (part: Parameters<typeof photoPart>[2]) => photoPart(scan, rig, part)!
    const [left, right, both] = [at(partOf('photo:wrist-l', 'accessory')), at('wrist-r'), at('gloves')]
    // the avatar's left is on the right of the picture
    expect(left.x).toBeGreaterThan(right.x)
    expect(left.y + left.size / 2).toBeCloseTo(right.y + right.size / 2, 0)
    expect(both.x).toBeLessThan(right.x + right.size)
    expect(both.x + both.size).toBeGreaterThan(left.x)
  })
  it('are unknown without a pose', () => {
    expect(photoPart({ ...scan, pose: { ...pose, q: [] } }, rig, 'top')).toBeNull()
  })
})
