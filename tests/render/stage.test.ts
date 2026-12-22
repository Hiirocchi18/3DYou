import { existsSync, readFileSync } from 'node:fs'
import { SphericalHarmonics3, Vector3 } from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { newAvatar } from '@/avatar/spec'
import { BACKDROPS } from '@/render/backdrops'
import { LIGHTS, shadeWith } from '@/render/lights'
import { Pace } from '@/render/quality'

describe('catalogues', () => {
  it('have unique ids, labels and what a new avatar asks for', () => {
    for (const list of [LIGHTS, BACKDROPS]) {
      expect(new Set(list.map((x) => x.id)).size).toBe(list.length)
      for (const { label } of list) expect(label).toMatch(/^[A-Z]/)
    }
    const { scene } = newAvatar()
    expect(LIGHTS.map((x) => x.id)).toContain(scene.light)
    expect(BACKDROPS.map((x) => x.id)).toContain(scene.backdrop)
  })

  it('name skins by tone alone, and every file is there', () => {
    const skins = JSON.parse(readFileSync('public/assets/skins/skins.json', 'utf8')) as { id: string; file: string; label: string; color: string }[]
    expect(skins.length).toBeGreaterThan(9)
    for (const s of skins) {
      expect(existsSync(`public/${s.file}`)).toBe(true)
      expect(s.color).toMatch(/^#[0-9a-f]{6}$/)
      expect(s.label).not.toMatch(/\b(male|female|man|woman|boy|girl|old|young|age|asian|african|european|caucasian|indian|white|black)\b/i)
    }
  })
})

describe('light of the photo', () => {
  it('is the irradiance of three.js over pi', () => {
    const light = Float32Array.from({ length: 27 }, (_, i) => Math.sin(i * 1.7) * 0.4 + (i < 3 ? 2 : 0))
    const sh = new SphericalHarmonics3().fromArray(Array.from(light))
    const want = new Vector3()
    for (let i = 0; i < 40; i++) {
      const n = new Vector3(Math.sin(i), Math.cos(i * 2.3), Math.sin(i * 0.7 + 1)).normalize()
      sh.getIrradianceAt(n, want)
      shadeWith(light, n.x, n.y, n.z).forEach((x, c) => expect(x).toBeCloseTo(want.getComponent(c) / Math.PI, 5))
    }
  })
})

describe('Pace', () => {
  const run = (pace: Pace, ms: number, pictures: number) => {
    let changes = 0
    for (let i = 0; i < pictures; i++) if (pace.add(ms)) changes++
    return changes
  }

  it('leaves a fast device alone', () => {
    const pace = new Pace('high')
    expect(run(pace, 16, 2000)).toBe(0)
    expect([pace.quality, pace.scale]).toEqual(['high', 1])
  })

  it('goes down on a slow one until nothing is left to save', () => {
    const pace = new Pace('high')
    run(pace, 40, 2000)
    expect(pace.quality).toBe('low')
    expect(pace.scale).toBeGreaterThanOrEqual(0.6)
  })

  it('helps a very slow device within seconds', () => {
    const pace = new Pace('high')
    expect(run(pace, 800, 12)).toBeGreaterThan(0)
  })

  it('takes no notice of pauses', () => {
    const pace = new Pace('high')
    for (let i = 0; i < 600; i++) pace.add(i % 20 ? 16 : 5000)
    expect(pace.quality).toBe('high')
    expect(pace.scale).toBe(1)
  })

  it('does not switch to and fro', () => {
    const pace = new Pace('high')
    let changes = 0
    for (let i = 0; i < 20000; i++) if (pace.add(pace.scale * pace.scale * 30)) changes++
    expect(changes).toBeLessThan(12)
  })
})
