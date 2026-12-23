import { describe, expect, it } from 'vitest'
import { newAvatar, wear } from '@/avatar/spec'
import { BONE_COUNT } from '@/body/skeleton'
import { newPose } from '@/motion/fk'
import { adjustToPose, changesBetween, poseToAdjust, sameCut } from '@/studio/changes'

const spec = newAvatar()
const true_ = (changes: object) => Object.entries(changes).filter(([, v]) => (typeof v === 'object' ? v.l || v.r : v)).map(([k]) => k)

describe('changesBetween', () => {
  it('asks for everything the first time', () => {
    expect(true_(changesBetween(null, { spec, scan: null }))).toEqual(expect.arrayContaining(['shape', 'outfit', 'look', 'hair', 'clip', 'scene', 'life']))
  })

  it('asks for nothing when nothing changed', () => {
    expect(true_(changesBetween({ spec, scan: null }, { spec: { ...spec, name: 'Other' }, scan: null }))).toEqual([])
  })

  it('names only what a change touches', () => {
    const with_ = (change: Partial<typeof spec>) => true_(changesBetween({ spec, scan: null }, { spec: { ...spec, ...change }, scan: null }))
    expect(with_({ body: structuredClone(spec.body) })).toEqual(['shape'])
    expect(with_({ skin: { ...spec.skin, shine: 1 } })).toEqual(['look'])
    expect(with_({ motion: { ...spec.motion, speed: 2 } })).toEqual(['speed'])
    expect(with_({ motion: { ...spec.motion, hands: { l: 'fist', r: null } } })).toEqual(['hands'])
    expect(with_({ scene: { ...spec.scene, grain: 1 } })).toEqual(['scene'])
  })
})

it('tells colours from cuts', () => {
  const a = [wear('classic-tee')]
  expect(sameCut(a, [{ ...a[0], colors: { main: '#ff0000' }, fabric: 'denim' }])).toBe(true)
  expect(sameCut(a, [{ ...a[0], ease: 0.4 }])).toBe(false)
  expect(sameCut(a, [{ ...a[0], adjust: { length: 1 } }])).toBe(false)
  expect(sameCut(a, [])).toBe(false)
})

it('keeps a pose in the document and gets it back', () => {
  const pose = newPose()
  pose.hip = [0.1, 0.9, -0.2]
  pose.q[5] = [Math.sin(0.4), 0, 0, Math.cos(0.4)]
  const back = adjustToPose(JSON.parse(JSON.stringify(poseToAdjust(pose))))
  expect(back.q).toHaveLength(BONE_COUNT)
  back.hip.forEach((v, i) => expect(v).toBeCloseTo(pose.hip[i], 4))
  back.q.forEach((q, i) => q.forEach((v, k) => expect(v).toBeCloseTo(pose.q[i][k], 4)))
})
