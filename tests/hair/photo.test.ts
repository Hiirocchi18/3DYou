import { describe, expect, it } from 'vitest'
import type { PhotoHairInput, PhotoSurface } from '@/avatar/types'
import { plane, samplePlane } from '@/core/image'
import { triangulate } from '@/core/mesh'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import { SKIN_BONE_COUNT } from '@/body/skeleton'
import { strandsFromPhoto } from '@/hair/fromPhoto'
import { withHairBehind } from '@/hair/photoReach'
import { PhotoHair } from '@/hair/photoView'
import { strandLength } from '@/hair/strands'
import { bed, buried, model, rooted, scalp } from './setup'

const DISTANCE = 3
const HEIGHT = 1.5
const rest = Float32Array.from(bed.rest)
const posed = rest.map((v, i) => v - [0, HEIGHT, DISTANCE][i % 3])

/** A drawn picture instead of a photo: the body, hair as a cap or a curtain around the head, and brown lines on it. */
function surface(camera: PhotoCamera, long: boolean, thick: number): PhotoSurface {
  const size = camera.width
  const projected = projectPoints(camera, posed.slice())
  const triangles = triangulate(model.quads)
  const { inverse } = renderDepth(projected, triangles, size, size)
  // the cap is the scalp, moved out
  const cap = posed.slice()
  const [cx, cy, cz] = [0, 1.58 - HEIGHT, -DISTANCE]
  for (let i = 0; i < cap.length; i += 3) {
    const d = [cap[i] - cx, cap[i + 1] - cy, cap[i + 2] - cz]
    const l = Math.hypot(...d) || 1
    for (let c = 0; c < 3; c++) cap[i + c] += (d[c] / l) * thick
  }
  const inHair = scalp.hairMask()
  const hairy = (v: number) => inHair([scalp.places[v * 3], scalp.places[v * 3 + 1], scalp.places[v * 3 + 2]], [0, 0, 0]) > 0.5
  const capTriangles = scalp.triangles.filter((_, i, all) => hairy(all[i - (i % 3)]))
  const over = renderDepth(projectPoints(camera, cap), capTriangles, size, size).inverse
  const [hair, person, skin, depth, none] = Array.from({ length: 5 }, () => plane(size, size))
  const image = new Uint8ClampedArray(size * size * 4).fill(255)
  const normals = new Float32Array(size * size * 3)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const wide = ((x - camera.cx) / camera.focal) * DISTANCE
      const high = ((camera.cy - y) / camera.focal) * DISTANCE + HEIGHT
      const curtain = long && Math.abs(wide) > 0.07 && Math.abs(wide) < 0.115 && high < 1.6 && high > 1.33
      const near = Math.max(over.data[i], curtain ? Math.max(1 / DISTANCE, inverse.data[i]) : 0)
      const isHair = near > 0 && near >= inverse.data[i]
      if (isHair) hair.data[i] = 1
      else if (inverse.data[i]) skin.data[i] = 1
      person.data[i] = hair.data[i] + skin.data[i]
      const shown = Math.max(near, inverse.data[i])
      depth.data[i] = shown ? 1 / shown : 0
      const line = 0.7 + 0.3 * Math.sin(x * 1.7)
      image.set(isHair ? [110 * line, 70 * line, 45 * line] : [205, 160, 140], i * 4)
      normals[i * 3 + 2] = 1
    }
  return {
    camera,
    depth,
    view: {
      size,
      crop: { cx: size / 2, cy: size / 2, half: size / 2 },
      image: { width: size, height: size, data: image },
      matte: person,
      classes: { background: { ...person, data: person.data.map((v) => 1 - v) }, hair, faceSkin: skin, bodySkin: none, clothes: none, other: none },
      normals: { width: size, height: size, data: normals },
    },
  }
}

function input(long: boolean, thick = 0.02): PhotoHairInput {
  const matrices = new Float32Array(SKIN_BONE_COUNT * 16)
  for (let b = 0; b < SKIN_BONE_COUNT; b++) matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -HEIGHT, -DISTANCE, 1], b * 16)
  return {
    model,
    head: surface({ width: 384, height: 384, focal: 2200, cx: 192, cy: 230 }, long, thick),
    body: surface({ width: 256, height: 256, focal: 380, cx: 128, cy: 40 }, long, thick),
    posed: posed.slice(),
    rest,
    matrices,
    light: null,
  }
}

const typical = (s: { positions: Float32Array; points: number; count: number }) => {
  const all = Array.from({ length: s.count }, (_, i) => strandLength(s.positions, s.points, i)).sort((a, b) => a - b)
  return all[Math.floor(all.length * 0.8)]
}

describe('hair from a photo', () => {
  const grown = [false, true].map((long) => strandsFromPhoto(input(long), { strands: 6000, seed: 3 }).hair!)

  it('covers the scalp and stays outside the head', () => {
    for (const s of grown) {
      expect(s.count).toBeGreaterThan(3000)
      expect(s.positions.every(Number.isFinite)).toBe(true)
      expect(rooted(s, bed.field)).toBeGreaterThan(0.98)
      expect(buried(s.positions, bed.field, 0.004)).toBeLessThan(0.01)
    }
  })

  it('grows as long as the picture shows, in its colour', () => {
    const [short, long] = grown
    expect(typical(short)).toBeLessThan(0.14)
    expect(typical(long)).toBeGreaterThan(typical(short) * 1.5)
    const sum = [0, 0, 0]
    long.colors.forEach((v, i) => (sum[i % 3] += v))
    expect(sum[0]).toBeGreaterThan(sum[1] * 1.3)
    expect(sum[1]).toBeGreaterThan(sum[2])
  })

  it('has no crowd of strands before the border that the picture shows', () => {
    const [, long] = grown
    const photo = input(true)
    const view = new PhotoHair(withHairBehind(photo, photo.head), 384, 0.015, 2)
    const px = [0, 0]
    // area of the hairs that lie 2 to 5 mm before the border, over the skin beside the face, and area of that strip
    let [hairs, strip] = [0, 0]
    const before = (x: number, y: number) => {
      const off = (samplePlane(view.edge, x, y) * DISTANCE) / view.camera.focal
      return off < -0.002 && off > -0.005 && view.camera.cy - y > (0.1 * view.camera.focal) / DISTANCE && view.nearest(view.front, x, y) > 0
    }
    for (let y = 0; y < view.size; y++) for (let x = 0; x < view.size; x++) if (before(x + 0.5, y + 0.5)) strip += (DISTANCE / view.camera.focal) ** 2
    for (let s = 0; s < long.count; s++)
      for (let i = 1; i < long.points; i++) {
        const [a, b] = [(s * long.points + i) * 3, (s * long.points + i - 1) * 3]
        const [x, y, z] = [0, 1, 2].map((c) => long.positions[a + c] - [0, HEIGHT, DISTANCE][c])
        const d = view.project(x, y, z, px)
        // hair behind the head does not count
        if (!view.covers(px[0], px[1], 4) || !before(px[0], px[1]) || d > view.nearest(view.front, px[0], px[1]) + 0.012) continue
        hairs += 2 * long.radii[s] * Math.hypot(long.positions[a] - long.positions[b], long.positions[a + 1] - long.positions[b + 1])
      }
    expect(strip).toBeGreaterThan(0.0002)
    expect(hairs / strip).toBeLessThan(1.25)
  })

  it('tells hair that is combed flat from clipped hair', () => {
    const [clipped, sleek] = [false, true].map((long) => strandsFromPhoto(input(long, 0.0025), { strands: 3000, seed: 3 }).hair!)
    expect(typical(clipped)).toBeLessThan(0.02)
    expect(typical(sleek)).toBeGreaterThan(0.12)
  })

  it('gives the same strands for the same photo', () => {
    const again = strandsFromPhoto(input(false), { strands: 6000, seed: 3 }).hair!
    expect(again.count).toBe(grown[0].count)
    expect(again.positions.every((v, i) => v === grown[0].positions[i])).toBe(true)
  })

  it('finds nothing when there is no hair in the picture', () => {
    const bald = input(false)
    for (const { view } of [bald.head, bald.body]) view.classes.hair.data.fill(0)
    expect(strandsFromPhoto(bald).hair).toBeNull()
  })
})

describe('hair behind the body', () => {
  it('is found where it shows again beside the waist, but not in the background', () => {
    const photo = input(true)
    const { view, camera } = photo.body
    const { size } = view
    // the same hair hangs beside the trunk, where it was taken for background, and something of its colour is far away
    const beside: number[] = []
    const far: number[] = []
    for (let y = 0; y < size; y++) {
      const high = ((camera.cy - y) / camera.focal) * DISTANCE + HEIGHT
      if (high > 1.3 || high < 1.12) continue
      for (let x = 1; x < size; x++) if (view.classes.background.data[y * size + x] > 0.5 && view.classes.faceSkin.data[y * size + x - 1] > 0.5 && x > size / 2) {
        for (let k = 0; k < 4; k++) beside.push(y * size + x + k)
        for (let k = 0; k < 4; k++) far.push(y * size + size - 12 + k)
        break
      }
    }
    for (const i of [...beside, ...far]) view.image.data.set([90, 57, 37], i * 4)
    const { classes } = withHairBehind(photo, photo.body).view
    const share = (list: number[]) => list.filter((i) => classes.hair.data[i] > 0.5).length / list.length
    expect(beside.length).toBeGreaterThan(40)
    expect(share(beside)).toBeGreaterThan(0.5)
    expect(share(far)).toBe(0)
  })
})
