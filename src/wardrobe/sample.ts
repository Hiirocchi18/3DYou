/** A stand-in for clothes measured in a photo: a dense shell with a picture that ends the cloth. For the test page and tests. */
import type { FittedGarment, ScanGarment } from '@/avatar/types'
import { rgba } from '@/core/image'
import { isCloth } from './cloth-mesh'

const SIZE = 1024
const LOW = 0.7
const TALL = 0.95

/** Turns the first part of a fitted top into a photo garment with four times the triangles. `body` is what it was fitted to. */
export function photoSample(top: FittedGarment, body: Float32Array): ScanGarment {
  const positions: number[] = []
  const uvs: number[] = []
  const bindIds: number[] = []
  const bindWeights: number[] = []
  const bones: number[] = []
  const weights: number[] = []
  const offsets: number[] = []
  const indices: number[] = []
  for (const { mesh } of top.parts) {
    if (!isCloth(mesh)) continue
    const p = mesh.positions
    const made = new Map<string, number>()
    const point = (a: number, b: number, back: boolean): number => {
      const key = `${Math.min(a, b)} ${Math.max(a, b)} ${back}`
      const known = made.get(key)
      if (known !== undefined) return known
      const id = positions.length / 3
      made.set(key, id)
      const at = [0, 1, 2].map((c) => (p[a * 3 + c] + p[b * 3 + c]) / 2)
      positions.push(...at)
      uvs.push(0.25 + at[0] / 2.4 + (back ? 0.5 : 0), (at[1] - LOW) / TALL)
      for (let k = 0; k < 3; k++) {
        bindIds.push(mesh.bindIds[a * 3 + k])
        bindWeights.push(mesh.bindWeights[a * 3 + k])
        offsets.push(at[k] - [0, 1, 2].reduce((sum, i) => sum + mesh.bindWeights[a * 3 + i] * body[mesh.bindIds[a * 3 + i] * 3 + k], 0))
      }
      for (let k = 0; k < 4; k++) {
        bones.push(mesh.bones[a * 4 + k])
        weights.push(mesh.weights[a * 4 + k])
      }
      return id
    }
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]
      const back = mesh.normals[a * 3 + 2] + mesh.normals[b * 3 + 2] + mesh.normals[c * 3 + 2] < 0
      const [u, v, w, x, y, z] = [point(a, a, back), point(b, b, back), point(c, c, back), point(a, b, back), point(b, c, back), point(c, a, back)]
      indices.push(u, x, z, x, v, y, z, y, w, x, y, z)
    }
  }
  const color = rgba(SIZE, SIZE)
  let hem = Infinity
  for (let i = 1; i < positions.length; i += 3) hem = Math.min(hem, positions[i])
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const [u, v] = [(x + 0.5) / SIZE, 1 - (y + 0.5) / SIZE]
      const height = LOW + v * TALL
      const across = ((u % 0.5) - 0.25) * 2.4
      const stripe = Math.floor(height / 0.045) % 2 ? 1 : 0.72
      const light = 0.93 + 0.07 * Math.sin(across * 41 + Math.sin(height * 30))
      // ends unevenly above the edge of the mesh, as outlines from a photo do
      const inside = height - hem - 0.05 - 0.006 * Math.sin(across * 60)
      color.data.set([190 * light * stripe, 120 * light * stripe, 78 * light, Math.min(255, Math.max(0, 128 + inside * 60000))], (y * SIZE + x) * 4)
    }
  return {
    id: 'photo-top', label: 'Top from the photo', slot: 'top', layer: 20, roughness: 0.85,
    uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), offsets: Float32Array.from(offsets),
    bindIds: Uint16Array.from(bindIds), bindWeights: Float32Array.from(bindWeights), bones: Uint16Array.from(bones), weights: Float32Array.from(weights),
    maps: { color, normal: null, extra: null },
  }
}
