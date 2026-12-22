import { readdirSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { BONES, type Pose } from '@/body/skeleton'
import { dist } from '@/core/vec'
import { decodeClip, encodeClip, sampleClip } from '@/motion/clip'
import { newPose } from '@/motion/fk'
import { CLIP_GROUPS, CLIPS, clipInfo, IDLE, loadClip, MANNEQUIN } from '@/motion/library'
import { jointAngles } from '@/motion/posing'
import { angle, keep, serveAssets, widest } from './setup'

beforeAll(serveAssets)

describe('clip library', () => {
  it('has a file for every entry and no other files', () => {
    const files = readdirSync('public/assets/motion').filter((f) => f.startsWith('clip-')).sort()
    expect(files).toEqual(CLIPS.map((c) => `clip-${c.id}.pack`).sort())
    expect(new Set(CLIPS.map((c) => c.label)).size).toBe(CLIPS.length)
    expect(CLIPS.length).toBeGreaterThanOrEqual(120)
    expect(clipInfo(IDLE)?.loop).toBe(true)
    for (const c of CLIPS) {
      expect(CLIP_GROUPS).toContain(c.group)
      expect(c.poster).toBeLessThanOrEqual(c.duration)
    }
  })

  it('closes every loop without a jump in place or speed', async () => {
    for (const { id, loop } of CLIPS) {
      if (!loop) continue
      const clip = await loadClip(id)
      const at = (t: number): Pose => keep(sampleClip(clip, t, newPose()))
      expect(widest(at(clip.duration - 1e-5), at(0)), id).toBeLessThan(0.01)
      expect(dist(at(clip.duration - 1e-5).hip, at(0).hip), id).toBeLessThan(0.004)
      // the change of speed across the seam is no harder than those inside the clip
      const step = 1 / 60
      const jerk = (t: number) => {
        const [a, b, c] = [at((t - step + clip.duration) % clip.duration), at(t), at(t + step)]
        return Math.max(...BONES.map((_, i) => Math.abs(angle(a.q[i], b.q[i]) - angle(b.q[i], c.q[i]))))
      }
      let inside = 0
      for (let t = 2 * step; t < clip.duration - 2 * step; t += step) inside = Math.max(inside, jerk(t))
      expect(jerk(0), id).toBeLessThan(2 * inside + 0.05)
    }
  })

  it('keeps elbows and knees from bending backwards', async () => {
    for (const { id, made } of CLIPS) {
      if (made) continue
      const clip = await loadClip(id)
      for (let t = 0; t < clip.duration; t += 0.2) {
        const pose = sampleClip(clip, t, newPose())
        for (const bone of ['lowerarm_l', 'lowerarm_r', 'calf_l', 'calf_r']) expect(jointAngles(MANNEQUIN.rig, pose, bone)[0], `${id} ${t.toFixed(1)} ${bone}`).toBeGreaterThan(-0.2)
      }
    }
  })

  it('stores rotations to a fraction of a degree', () => {
    const frames = Array.from({ length: 20 }, (_, f): Pose => ({
      hip: [Math.sin(f / 4) * 0.2, 1, 0],
      q: BONES.map((_, b) => {
        const a = Math.sin(f / 5 + b) * 0.7
        return [Math.sin(a), 0, 0, Math.cos(a)]
      }),
    }))
    const back = decodeClip(encodeClip({ id: 'test', duration: 1, loop: false, heading: 0 }, frames))
    frames.forEach((frame, f) => {
      const pose = sampleClip(back, f / 19, newPose())
      expect(widest(frame, pose)).toBeLessThan(0.006)
      expect(dist(frame.hip, pose.hip)).toBeLessThan(0.001)
    })
  })
})
