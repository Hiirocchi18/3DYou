/** From a view of the photo and the posed body to the depth of everything visible in it. */
import type { PhotoSurface } from '@/avatar/types'
import type { Plane } from '@/core/image'
import { projectPoints, renderDepth, type DepthBuffer, type PhotoCamera } from '@/core/raster'
import type { ClassMap, Crop, View } from '@/photo/types'
import { integrateNormals, jumpMap } from './depth'

/** The photo's camera in the pixels of a square view. */
export function viewCamera(camera: PhotoCamera, crop: Crop, size: number): PhotoCamera {
  const scale = size / (2 * crop.half)
  return { width: size, height: size, focal: camera.focal * scale, cx: (camera.cx - crop.cx + crop.half) * scale, cy: (camera.cy - crop.cy + crop.half) * scale }
}

export const MATERIALS = ['background', 'hair', 'skin', 'clothes', 'other'] as const

/** The most likely material per pixel, as an index into MATERIALS. Background only counts outside the person. */
export function materialMap(classes: ClassMap): Uint8Array {
  const { hair, bodySkin, faceSkin, clothes, other } = classes
  return Uint8Array.from(hair.data, (h, i) => {
    const skin = bodySkin.data[i] + faceSkin.data[i]
    const best = Math.max(h, skin, clothes.data[i], other.data[i])
    if (best < 0.05) return 0
    return best === h ? 1 : best === skin ? 2 : best === clothes.data[i] ? 3 : 4
  })
}

export interface MeasuredSurface extends PhotoSurface {
  /** The fitted body in the same view. */
  model: DepthBuffer
  materials: Uint8Array
}

/**
 * Depth of the visible surface. `reach` is the size in metres above which the fitted body decides and below
 * which the measured directions do.
 */
export function measureSurface(view: View, mask: Plane, camera: PhotoCamera, posed: Float32Array, triangles: ArrayLike<number>, reach: number): MeasuredSurface {
  const { size } = view
  const cam = viewCamera(camera, view.crop, size)
  const model = renderDepth(projectPoints(cam, posed), triangles, size, size)
  const prior: Plane = { width: size, height: size, data: model.inverse.data.map((v) => (v > 0 ? 1 / v : 0)) }
  const materials = materialMap(view.classes)
  let near = 0
  let count = 0
  for (const v of model.inverse.data)
    if (v > 0) {
      near += 1 / v
      count++
    }
  const pixelsPerMillimetre = (cam.focal / (count ? near / count : 1)) * 0.001
  const depth = integrateNormals({ camera: cam, normals: view.normals, mask, prior, jumps: jumpMap(prior, materials, 0.025, 14 * pixelsPerMillimetre), reach })
  return { view, camera: cam, depth, model, materials }
}
