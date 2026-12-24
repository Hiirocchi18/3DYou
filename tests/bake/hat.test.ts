import { describe, expect, it } from 'vitest'
import { BONE } from '@/body/skeleton'
import { srgbToLinear } from '@/core/image'
import { bakeHat } from '@/bake/hat'
import { fitHat } from '@/fit/hat'
import { beanie, CAMERA, madeUpHead, MATRIX, MIDDLE, photoOf } from '../fit/hatted'

describe('a hat to wear', () => {
  const head = madeUpHead()
  const sight = photoOf([beanie()])
  const shape = fitHat(head, sight)!
  const scalp = Array.from({ length: head.rest.length / 3 }, (_, i) => i).filter((v) => head.rest[v * 3 + 1] > MIDDLE[1])
  const blue = [0.03, 0.06, 0.2]
  // the light comes from the left
  const lamp = ([x]: number[], out: number[]) => out.fill(1 + 0.5 * x)
  const garment = bakeHat({
    shape, rest: head.rest, scalp, matrix: MATRIX, camera: CAMERA, lamp,
    color: (x, _y, out) => blue.forEach((v, c) => (out[c] = v * (1 + 0.3 * Math.sin(x)))),
    inside: (x, y) => sight.mask.data[(y | 0) * CAMERA.width + (x | 0)],
  })!

  it('hangs on the head alone', () => {
    const n = garment.offsets.length / 3
    expect(garment.slot).toBe('hat')
    expect(garment.uvs.length).toBe(n * 2)
    for (let v = 0; v < n; v++) {
      expect(garment.bones[v * 4]).toBe(BONE.head)
      expect(garment.weights[v * 4]).toBe(1)
    }
    expect([...garment.offsets, ...garment.uvs].every(Number.isFinite)).toBe(true)
    expect(garment.indices.every((v) => v < n)).toBe(true)
  })

  it('looks outwards', () => {
    const at = (v: number) => [0, 1, 2].map((c) => garment.offsets[v * 3 + c] + head.rest[garment.bindIds[v * 3] * 3 + c])
    let [out, all] = [0, 0]
    for (let t = 0; t < garment.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(garment.indices[t + k]))
      const [u, v] = [[0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => c[k] - a[k])]
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      const facing = n.reduce((sum, x, k) => sum + x * (a[k] - MIDDLE[k]), 0)
      if (Math.abs(facing) < 1e-12) continue
      all++
      if (facing > 0) out++
    }
    // all but the turned in edge
    expect(out / all).toBeGreaterThan(0.9)
  })

  it('has the colour of the photo on every side', () => {
    const { data, width, height } = garment.maps.color
    for (const x of [0.01, 0.25, 0.5, 0.75]) {
      const sum = [0, 0, 0]
      for (let k = 0; k < 400; k++) for (let c = 0; c < 3; c++) sum[c] += srgbToLinear(data[((height >> 1) * width + ((Math.floor(x * width) + k) % width)) * 4 + c] / 255) / 400
      expect(sum[2] / sum[0]).toBeGreaterThan(4)
      expect(sum[2]).toBeGreaterThan(0.1)
      expect(sum[2]).toBeLessThan(0.32)
    }
  })
})
