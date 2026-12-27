import { beforeAll, describe, expect, it } from 'vitest'
import { BONE, restPose, SIDES, solvePose, type Pose } from '@/body/skeleton'
import { SKIN_VERTS } from '@/body/BodyModel'
import { triangulate, vertexNormals } from '@/core/mesh'
import { add, dist, rotate } from '@/core/vec'
import { bodyFigure, lowest, type Worn } from '@/motion/figure'
import { Performer, POSES } from '@/motion'
import { FABRICS } from '@/wardrobe/fabrics'
import { ball, BODIES, keep, model, serveAssets, widest } from './setup'

beforeAll(serveAssets)

const start = (name = 'average') => {
  const { rig, positions } = BODIES[name]
  return new Performer(rig, { model, positions })
}
const STEP = 1 / 60

/** Cloth all over the body, `thick` outside the skin. */
function coatOf(positions: Float32Array, thick: number): Worn {
  const normals = vertexNormals(positions, triangulate(model.quads))
  const cloth = positions.slice(0, SKIN_VERTS * 3).map((x, i) => x + normals[i] * thick)
  const mesh = { positions: cloth, normals, uvs: new Float32Array(SKIN_VERTS * 2), indices: new Uint32Array(0), bones: Uint16Array.from(model.skinBones), weights: Float32Array.from(model.skinWeights) }
  return { slot: 'outer', parts: [{ id: 'main', label: 'Coat', mesh, fabric: FABRICS[0], color: '#000000', twoSided: false }] }
}

describe('Performer', () => {
  it('keeps standing feet in place and on the floor on every body', async () => {
    for (const [name, { rig, positions }] of Object.entries(BODIES)) {
      const performer = start(name)
      const figure = bodyFigure(rig, model, positions)
      for (const id of ['idle', 'arms-folded', 'talk', 'boxing-guard', 'golf-swing', 'pose-hands-on-hips']) {
        await performer.play(id, { fade: 0 })
        performer.finish()
        let before = solvePose(rig, performer.update(0).pose)
        let planted = { l: false, r: false }
        for (let i = 0; i < 180; i++) {
          const now = performer.update(STEP)
          const world = solvePose(rig, now.pose)
          for (const s of SIDES) {
            const [a, b] = [ball(before, s), ball(world, s)]
            if (planted[s] && now.planted[s]) expect(Math.hypot(a[0] - b[0], a[2] - b[2]) / STEP, `${name} ${id} ${s} ${i}`).toBeLessThan(0.3)
            expect(lowest(figure, world, s === 'l' ? 'footL' : 'footR'), `${name} ${id}`).toBeGreaterThan(-0.006)
          }
          before = world
          planted = { ...now.planted }
        }
      }
    }
  })

  it('never jumps: starting, fading, interrupting, and returning to the idle', async () => {
    const performer = start()
    performer.finish()
    let last: Pose = keep(performer.update(STEP).pose)
    const run = (seconds: number, what: string) => {
      for (let t = 0; t < seconds; t += STEP) {
        const next = keep(performer.update(STEP).pose)
        expect(widest(last, next), what).toBeLessThan(0.45)
        expect(dist(last.hip, next.hip), what).toBeLessThan(0.08)
        last = next
      }
    }
    await performer.play('idle')
    run(1, 'idle')
    await performer.play('wave')
    run(0.2, 'wave')
    await performer.play('pose-floor')
    run(0.2, 'interrupted')
    await performer.hand('l', 'Point')
    await performer.play('nod')
    run(1, 'nod')
    await performer.hand('l', 'Resolve')
    run(performer.duration, 'nod to its end')
    await new Promise((done) => setTimeout(done, 10))
    run(2, 'back to idle')
    performer.hold(restPose(BODIES.average.rig))
    run(1, 'hold')
  })

  it('leads the feet of a walk into a new stance without a jump, whenever it is asked to', async () => {
    const { rig } = BODIES.average
    for (const to of ['sit', 'wave'])
      for (let begun = 60; begun < 160; begun += 9) {
        const performer = start()
        await performer.play('walk', { fade: 0 })
        performer.finish()
        for (let i = 0; i < begun; i++) performer.update(STEP)
        await performer.play(to)
        const speeds: Record<'l' | 'r', number | null> = { l: null, r: null }
        let before = solvePose(rig, performer.update(STEP).pose)
        for (let i = 0; i < 60; i++) {
          const world = solvePose(rig, performer.update(STEP).pose)
          for (const s of SIDES) {
            const speed = dist(world.p[BONE[`foot_${s}`]], before.p[BONE[`foot_${s}`]]) / STEP
            const last = speeds[s]
            // metres a second gained or lost within one frame. A foot that landed used to be back in the air a moment later
            if (last !== null) expect(Math.abs(speed - last), `${to}, ${begun} frames into the walk, ${s} at ${i}`).toBeLessThan(3)
            speeds[s] = speed
          }
          before = world
        }
      }
  })

  it('reports time, seeks, pauses and changes speed', async () => {
    const performer = start()
    await performer.play('walk', { fade: 0, speed: 2 })
    for (let i = 0; i < 12; i++) performer.update(STEP)
    expect(performer.time).toBeCloseTo(0.4, 2)
    performer.seek(0.25)
    expect(performer.time).toBeCloseTo(0.25)
    performer.playing = false
    performer.setLife({ breathing: 0, blink: false })
    const a = keep(performer.update(0.05).pose)
    expect(performer.time).toBeCloseTo(0.25)
    const b = keep(performer.update(0.05).pose)
    expect(a.q[BONE.thigh_l]).toEqual(b.q[BONE.thigh_l])
    await expect(performer.play('no-such-clip')).rejects.toThrow()
  })

  it('shows a held pose as given', () => {
    const performer = start()
    const { rig } = BODIES.average
    const pose = restPose(rig)
    pose.q[BONE.upperarm_l] = [0.3, 0.1, 0, Math.sqrt(1 - 0.1)]
    performer.setLife({ breathing: 0, blink: false })
    performer.hold(pose, 0)
    performer.finish()
    const shown = performer.update(0).pose
    expect(widest(pose, shown)).toBeLessThan(0.03)
  })

  it('keeps feet planted when the body changes', async () => {
    const performer = start()
    await performer.play('idle', { fade: 0 })
    performer.update(STEP)
    for (const { rig, positions } of Object.values(BODIES)) {
      performer.setRig(rig, { model, positions })
      for (let i = 0; i < 20; i++) performer.update(STEP)
      const figure = bodyFigure(rig, model, positions)
      const world = solvePose(rig, performer.update(STEP).pose)
      for (const g of ['footL', 'footR'] as const) expect(Math.abs(lowest(figure, world, g))).toBeLessThan(0.006)
    }
  })

  it('looks at the viewer with eyes first, and not behind its back', async () => {
    const performer = start()
    performer.setLife({ breathing: 0, blink: true })
    await performer.play('idle', { fade: 0 })
    performer.finish()
    performer.update(STEP)
    performer.lookAt([1.5, 1.6, 2])
    const forward = keep(performer.update(0).pose)
    let eyes = 0
    for (let i = 0; i < 9; i++) eyes = performer.update(STEP).gaze.yaw
    const early = widest({ ...forward, q: [forward.q[BONE.head]] }, { hip: [0, 0, 0], q: [performer.update(0).pose.q[BONE.head]] })
    expect(eyes).toBeGreaterThan(early)
    for (let i = 0; i < 200; i++) performer.update(STEP)
    expect(Math.abs(performer.update(0).gaze.yaw)).toBeLessThan(0.45)
    performer.lookAt([0.1, 1.5, -3])
    for (let i = 0; i < 200; i++) performer.update(STEP)
    expect(Math.abs(performer.update(0).gaze.yaw)).toBeLessThan(0.2)
  })

  it('blinks now and then, about as often as people do', () => {
    const performer = start()
    let blinks = 0
    let shut = false
    for (let i = 0; i < 60 * 60; i++) {
      const lid = performer.update(STEP).face.eyeBlinkLeft ?? 0
      expect(lid).toBeGreaterThanOrEqual(0)
      expect(lid).toBeLessThanOrEqual(1)
      if (lid > 0.8 && !shut) blinks++
      shut = shut ? lid > 0.2 : lid > 0.8
    }
    expect(blinks).toBeGreaterThan(7)
    expect(blinks).toBeLessThan(40)
  })

  it('adds the offsets of the visitor', () => {
    const performer = start()
    performer.setLife({ breathing: 0, blink: false })
    performer.finish()
    const before = keep(performer.update(0).pose)
    performer.setAdjust({ lowerarm_r: [0.8, 0, 0], thigh_l: [-0.6, 0, 0] })
    const after = performer.update(0).pose
    expect(widest({ ...before, q: [before.q[BONE.lowerarm_r]] }, { ...after, q: [after.q[BONE.lowerarm_r]] })).toBeCloseTo(0.8, 1)
    const { rig, positions } = BODIES.average
    const figure = bodyFigure(rig, model, positions)
    const world = solvePose(rig, after)
    expect(Math.min(lowest(figure, world, 'footL'), lowest(figure, world, 'footR'))).toBeCloseTo(0, 2)
  })

  it('rests hands on thick clothes, not inside them, and leaves a held pose alone', async () => {
    const { rig, positions } = BODIES.average
    const coat = coatOf(positions, 0.04)
    const palms = async (worn: boolean) => {
      const performer = start()
      if (worn) performer.wear([coat])
      await performer.play('pose-hands-on-hips', { fade: 0 })
      performer.finish()
      const { palm } = bodyFigure(rig, model, positions)
      const world = solvePose(rig, performer.update(0).pose)
      return SIDES.map((s) => Math.abs(add(world.p[BONE[`hand_${s}`]], rotate(world.q[BONE[`hand_${s}`]], palm[s]))[0]))
    }
    const [bare, dressed] = [await palms(false), await palms(true)]
    for (const s of [0, 1]) {
      expect(dressed[s] - bare[s]).toBeGreaterThan(0.02)
      expect(dressed[s] - bare[s]).toBeLessThan(0.06)
    }

    const performer = start()
    performer.setLife({ breathing: 0, blink: false })
    const pose = restPose(rig)
    performer.hold(pose, 0)
    performer.finish()
    const before = keep(performer.update(0).pose)
    performer.wear([coat])
    expect(widest(before, performer.update(0).pose)).toBeLessThan(1e-3)
  })

  it('takes up every still pose on every body', async () => {
    expect(POSES.length).toBeGreaterThanOrEqual(16)
    for (const [name, { rig, positions }] of Object.entries(BODIES)) {
      const performer = start(name)
      const figure = bodyFigure(rig, model, positions)
      for (const { id } of POSES) {
        await performer.play(id, { fade: 0 })
        performer.finish()
        const world = solvePose(rig, performer.update(0).pose)
        const low = Math.min(...(['footL', 'footR', 'body'] as const).map((g) => lowest(figure, world, g)))
        expect(low, `${name} ${id}`).toBeGreaterThan(-0.025)
      }
    }
  })

  it('takes well under a millisecond per frame', async () => {
    const performer = start()
    await performer.play('dance-roll')
    for (let i = 0; i < 300; i++) performer.update(STEP)
    const from = performance.now()
    for (let i = 0; i < 600; i++) performer.update(STEP)
    expect((performance.now() - from) / 600).toBeLessThan(1)
  })
})
