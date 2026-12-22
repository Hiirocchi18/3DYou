import { beforeAll, describe, expect, it } from 'vitest'
import type { Quat } from '@/core/vec'
import { bodyFigure } from '@/motion/figure'
import { fitHandClip, HAND_CLIPS, HAND_GROUPS, loadHands, sampleHand } from '@/motion/hands'
import { angle, BODIES, model, serveAssets } from './setup'

beforeAll(serveAssets)
const figure = (name: string) => bodyFigure(BODIES[name].rig, model, BODIES[name].positions)
const sixteen = () => Array.from({ length: 16 }, (): Quat => [0, 0, 0, 1])

describe('hand animations', () => {
  it('lists all 64 with labels, groups and a still moment', () => {
    expect(HAND_CLIPS.length).toBe(64)
    for (const c of HAND_CLIPS) {
      expect(HAND_GROUPS).toContain(c.group)
      expect(c.label.length).toBeGreaterThan(2)
      expect(c.poster).toBeLessThanOrEqual(c.duration)
    }
  })

  it('fits every one to a hand', async () => {
    const pack = await loadHands()
    const body = figure('large')
    for (const { id } of HAND_CLIPS) expect(fitHandClip(pack, body, 'r', id).q.every(Number.isFinite), id).toBe(true)
  })

  it('moves the left hand as the exact mirror of the right', async () => {
    const pack = await loadHands()
    const body = figure('average')
    // the skin of the base mesh is not quite symmetric, so measure one hand for both
    const { handSkin, ...bare } = body
    void handSkin
    for (const id of ['Wave', 'Circle', 'Resolve', 'Line']) {
      const [l, r] = [fitHandClip(pack, bare, 'l', id), fitHandClip(pack, bare, 'r', id)]
      const [a, b] = [sixteen(), sixteen()]
      for (let t = 0; t < l.duration; t += 0.13) {
        sampleHand(l, t, a)
        sampleHand(r, t, b)
        a.forEach((q, i) => expect(angle(q, [b[i][0], -b[i][1], -b[i][2], b[i][3]]), `${id} ${i}`).toBeLessThan(0.02))
      }
    }
  })

  it('repeats without a jump, also when the grip has changed', async () => {
    const pack = await loadHands()
    const body = figure('average')
    for (const { id, loop, seam } of HAND_CLIPS) {
      if (!loop && !seam) continue
      const clip = fitHandClip(pack, body, 'l', id)
      const [a, b] = [sixteen(), sixteen()]
      sampleHand(clip, clip.duration - 1e-4, a)
      sampleHand(clip, 0, b)
      a.forEach((q, i) => expect(angle(q, b[i]), `${id} ${i}`).toBeLessThan(0.12))
    }
  })
})
