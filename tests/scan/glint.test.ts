import { describe, expect, it } from 'vitest'
import { DOME, DOME_AT, IRIS } from '@/body/eyes'
import { add, dot, mul, sub, unit, type Vec3 } from '@/core/vec'
import { glintOf, usualGlint } from '@/scan/glint'

const eye = { centre: [0.03, 0.02, -0.6] as Vec3, radius: 0.015 }
const camera = { focal: 2000, cx: 500, cy: 500, width: 1000, height: 1000 }

/** Where the photo shows the reflection of a light on the cornea, in radii of the iris from its middle, x right and y down. */
function seen(towards: Vec3, sight: Vec3): [number, number] {
  const middle = add(eye.centre, mul(sight, DOME_AT * eye.radius))
  // the place that mirrors the light to the camera: its normal is halfway between both
  let place = middle
  for (let i = 0; i < 20; i++) place = add(middle, mul(unit(add(towards, unit(mul(place, -1)))), DOME * eye.radius))
  const iris = add(eye.centre, mul(sight, Math.sqrt(1 - IRIS * IRIS) * eye.radius))
  const size = (IRIS * eye.radius) / -iris[2]
  return [(place[0] / -place[2] - iris[0] / -iris[2]) / size, -(place[1] / -place[2] - iris[1] / -iris[2]) / size]
}

describe('reflections on the eyes', () => {
  it('tell from where the light comes', () => {
    for (const sight of [[0, 0, 1], [0.2, -0.1, 0.97]] as Vec3[])
      for (const light of [[0, 0.5, 1], [-0.8, 0.6, 1], [0.5, 0.2, 1]] as Vec3[]) {
        const at = seen(unit(light), unit(sight))
        const glint = glintOf({ at, power: [2, 2, 2] }, 8, eye, unit(sight), camera)!
        expect(dot(glint.towards, unit(light))).toBeGreaterThan(0.9999)
      }
  })

  it('are as large as they are on the eye, however many pixels the photo has', () => {
    const [small, large] = [4, 16].map((pixels) => glintOf({ at: [0, -0.3], power: [pixels ** 2, pixels ** 2, pixels ** 2] }, pixels, eye, [0, 0, 1], camera)!)
    expect(small.power[0]).toBeCloseTo(large.power[0], 6)
    // nothing shines beside the cornea
    expect(glintOf({ at: [4, 0], power: [1, 1, 1] }, 8, eye, [0, 0, 1], camera)).toBeNull()
  })

  it('stand above and in front when the photo is too small to show them', () => {
    const left = Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 1 : i >= 9 && i < 12 ? 0.6 : 0))
    const { towards, power } = usualGlint(left, [0.5, 0.4, 0.3])
    expect(towards[0]).toBeGreaterThan(0.3)
    expect(Math.min(towards[1], towards[2])).toBeGreaterThan(0.1)
    expect(Math.hypot(...sub(towards, [0, 0, 0]))).toBeCloseTo(1, 6)
    expect(power[0]).toBeGreaterThan(power[2])
  })
})
