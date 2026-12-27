import { describe, expect, it } from 'vitest'
import { OVAL } from '@/bake/rings'
import { outlineOf } from '@/bake/seen'

describe('the outline of the face', () => {
  // a round face of 40 pixels around (60, 50)
  const [width, height] = [120, 100]
  const points = new Float32Array(478 * 3)
  OVAL.forEach((id, i) => {
    const turn = (i / OVAL.length) * 2 * Math.PI
    points.set([60 + 40 * Math.sin(turn), 50 - 40 * Math.cos(turn), 0], id * 3)
  })
  const parts = Uint8Array.from({ length: width * height }, (_, i) => (Math.hypot((i % width) - 60, Math.floor(i / width) - 50) < 40 ? 1 : 0))
  const outline = outlineOf(parts, { points }, { x: 0, y: 0, scale: 1, image: { width, height } })

  it('is where a collar can lie over the jaw', () => {
    expect(outline(60, 88)).toBe(1)
    expect(outline(22, 50)).toBe(1)
  })
  it('leaves chin, cheeks and beards further inside alone', () => {
    for (const [x, y] of [[60, 50], [60, 80], [35, 65], [80, 30]]) expect(outline(x, y)).toBe(0)
  })
  it('means nothing without a face', () => {
    expect(outlineOf(parts, null, { x: 0, y: 0, scale: 1, image: { width, height } })(60, 88)).toBe(0)
  })
})
