import { readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { BONE, BONES, type Pose } from '@/body/skeleton'
import { readPack } from '@/core/pack'
import { dist } from '@/core/vec'
import { decodeClip, encodeClip, sampleClip, type ClipData } from '@/motion/clip'
import { lowest } from '@/motion/figure'
import { fk, newPose, newWorld } from '@/motion/fk'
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

  it('walks with knees that neither snap straight nor lock', async () => {
    const step = 1 / 60
    for (const { id, group } of CLIPS) {
      if (group !== 'Walking') continue
      const clip = await loadClip(id)
      for (const bone of ['calf_l', 'calf_r']) {
        const bend = Array.from({ length: Math.ceil(clip.duration / step) + 1 }, (_, f) => jointAngles(MANNEQUIN.rig, sampleClip(clip, f * step, newPose()), bone)[0])
        // people stretch the knee with six to eight radians a second before the heel lands
        for (let f = 1; f < bend.length; f++) expect(bend[f - 1] - bend[f], `${id} ${(f * step).toFixed(2)} ${bone}`).toBeLessThan(10.5 * step)
        expect(Math.min(...bend), `${id} ${bone}`).toBeGreaterThan(0.04)
      }
    }
  })

  it('leaves the feet of walking clips where they were', async () => {
    const stored = decodeClip(await readPack<ClipData>(new Uint8Array(readFileSync('public/assets/motion/clip-walk-relaxed.pack'))))
    const soft = await loadClip('walk-relaxed')
    const [a, b] = [newWorld(), newWorld()]
    let moved = 0
    for (let f = 0; f < stored.frames; f++) {
      const t = (f / (stored.frames - 1)) * stored.duration * 0.9999
      fk(MANNEQUIN.rig, sampleClip(stored, t, newPose()), a)
      fk(MANNEQUIN.rig, sampleClip(soft, t, newPose()), b)
      for (const foot of ['footL', 'footR'] as const) {
        const ball = BONE[foot === 'footL' ? 'ball_l' : 'ball_r']
        if (lowest(MANNEQUIN, a, foot) < 0.02 * MANNEQUIN.rig.leg) expect(dist(a.p[ball], b.p[ball]), `${foot} ${t.toFixed(2)}`).toBeLessThan(0.004)
        moved = Math.max(moved, dist(a.p[ball], b.p[ball]))
      }
      expect(a.p[0][1] - b.p[0][1], `hips ${t.toFixed(2)}`).toBeLessThan(0.02)
    }
    expect(moved).toBeLessThan(0.05)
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
