import { describe, expect, it } from 'vitest'
import type { FittedGarment } from '@/avatar/types'
import { SKIN_VERTS, SKIRT_VERTS, VERTS } from '@/body/BodyModel'
import type { ClothMesh } from '@/wardrobe/cloth-mesh'
import { press, trimCovered } from '@/wardrobe/layers'

const [COLUMNS, ROWS] = [48, 14]

/** A tube around the legs. `open` leaves out the front up to this angle on either side. */
function tube(slot: 'bottom' | 'top', layer: number, radius: number, open = 0): FittedGarment {
  const count = COLUMNS * ROWS
  const mesh = { positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), uvs: new Float32Array(count * 2), bones: new Uint16Array(count * 4), weights: new Float32Array(count * 4), bindIds: new Uint16Array(count * 3), bindWeights: new Float32Array(count * 3), offsets: new Float32Array(count * 3) }
  const indices: number[] = []
  const angle = (k: number) => ((k + 0.5) / COLUMNS) * 2 * Math.PI - Math.PI
  for (let r = 0; r < ROWS; r++)
    for (let k = 0; k < COLUMNS; k++) {
      const i = r * COLUMNS + k
      const [x, z] = [Math.sin(angle(k)), Math.cos(angle(k))]
      mesh.positions.set([x * radius, 0.7 - r * 0.012, z * radius], i * 3)
      mesh.normals.set([x, 0, z], i * 3)
      mesh.weights[i * 4] = 1
      mesh.bindIds.fill(SKIRT_VERTS[0] + i, i * 3, i * 3 + 3)
      mesh.bindWeights[i * 3] = 1
      if (r === ROWS - 1 || (Math.abs(angle(k)) < open && Math.abs(angle((k + 1) % COLUMNS)) < open)) continue
      const next = r * COLUMNS + ((k + 1) % COLUMNS)
      indices.push(i, i + COLUMNS, next, next, i + COLUMNS, next + COLUMNS)
    }
  return { id: slot, slot, layer, parts: [{ id: 'cloth', mesh: { ...mesh, indices: Uint32Array.from(indices) } as unknown as ClothMesh }], hides: new Uint8Array(SKIN_VERTS), covers: { top: false, bottom: false } } as unknown as FittedGarment
}

describe('a skirt below an open coat', () => {
  const skirt = tube('bottom', 1, 0.05)
  // the surface that carries the skirt is wider than the skirt itself
  const base = new Float32Array(VERTS * 3)
  const from = skirt.parts[0].mesh.positions
  for (let i = 0; i < from.length; i += 3) base.set([from[i] * 1.15, from[i + 1], from[i + 2] * 1.15], SKIRT_VERTS[0] * 3 + i)
  const coat = tube('top', 20, 0.056, 0.9)
  const pressed = press(skirt, [coat], base)
  const seen = trimCovered(pressed, [coat]).parts[0].mesh
  /** Angles, away from the front, of all triangles that are left. */
  const angles = Array.from({ length: seen.indices.length / 3 }, (_, t) => {
    const [x, z] = [0, 2].map((c) => [0, 1, 2].reduce((sum, k) => sum + seen.positions[seen.indices[t * 3 + k] * 3 + c], 0))
    return Math.abs(Math.atan2(x, z))
  })

  it('stays whole where the coat is open', () => {
    const whole = skirt.parts[0].mesh.indices.length / 3
    expect(angles.filter((a) => a < 0.9).length).toBeGreaterThan(0.9 / Math.PI * whole * 0.95)
  })
  it('is left out below the back of the coat', () => expect(Math.max(...angles)).toBeLessThan(1.6))
  it('is not pushed out by the surface that carries it', () => {
    const at = pressed.parts[0].mesh.positions
    for (let i = 0; i < at.length; i += 3) expect(Math.hypot(at[i], at[i + 2])).toBeLessThan(0.0505)
  })
})
