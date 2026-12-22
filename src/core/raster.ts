import type { Plane } from './image'

/**
 * Calls visit for every pixel whose centre lies inside a triangle. Vertices are packed with the given
 * stride; x and y (in pixels, top-left origin) come first. Works for both windings.
 */
export function rasterTriangles(
  vertices: ArrayLike<number>,
  stride: number,
  indices: ArrayLike<number>,
  width: number,
  height: number,
  visit: (pixel: number, triangle: number, b0: number, b1: number, b2: number) => void,
): void {
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * stride
    const b = indices[t + 1] * stride
    const c = indices[t + 2] * stride
    const ax = vertices[a]
    const ay = vertices[a + 1]
    const bx = vertices[b]
    const by = vertices[b + 1]
    const cx = vertices[c]
    const cy = vertices[c + 1]
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (!(Math.abs(area) > 1e-12)) continue
    const inv = 1 / area
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5))
    const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5))
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5))
    const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5))
    const step1 = (cy - ay) * inv
    const step2 = -(by - ay) * inv
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5
      const px = x0 + 0.5
      let b1 = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) * inv
      let b2 = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) * inv
      for (let x = x0; x <= x1; x++) {
        const b0 = 1 - b1 - b2
        if (b0 >= -1e-9 && b1 >= -1e-9 && b2 >= -1e-9) visit(y * width + x, t / 3, b0, b1, b2)
        b1 += step1
        b2 += step2
      }
    }
  }
}

/**
 * Pinhole camera at the origin, looking down -Z with +Y up (three.js camera space). Focal length and
 * principal point are in pixels of a width x height image with a top-left origin.
 */
export interface PhotoCamera {
  width: number
  height: number
  focal: number
  cx: number
  cy: number
}

/** Projects camera-space points to packed (x, y, 1/depth). Points behind the camera get 1/depth = 0. */
export function projectPoints(camera: PhotoCamera, points: Float32Array, out = new Float32Array(points.length)): Float32Array {
  for (let i = 0; i < points.length; i += 3) {
    const depth = -points[i + 2]
    const inv = depth > 1e-6 ? 1 / depth : 0
    out[i] = camera.cx + camera.focal * points[i] * inv
    out[i + 1] = camera.cy - camera.focal * points[i + 1] * inv
    out[i + 2] = inv
  }
  return out
}

export interface DepthBuffer {
  /** Inverse depth of the nearest surface; 0 where nothing was drawn. */
  inverse: Plane
  /** Index of the nearest triangle, or -1. */
  triangle: Int32Array
}

/** Rasterises projected points (x, y, 1/depth). Triangles with a vertex behind the camera are skipped. */
export function renderDepth(projected: Float32Array, indices: ArrayLike<number>, width: number, height: number): DepthBuffer {
  const inverse: Plane = { width, height, data: new Float32Array(width * height) }
  const triangle = new Int32Array(width * height).fill(-1)
  rasterTriangles(projected, 3, indices, width, height, (pixel, t, b0, b1, b2) => {
    const ia = projected[indices[t * 3] * 3 + 2]
    const ib = projected[indices[t * 3 + 1] * 3 + 2]
    const ic = projected[indices[t * 3 + 2] * 3 + 2]
    if (ia === 0 || ib === 0 || ic === 0) return
    const inv = b0 * ia + b1 * ib + b2 * ic
    if (inv > inverse.data[pixel]) {
      inverse.data[pixel] = inv
      triangle[pixel] = t
    }
  })
  return { inverse, triangle }
}

/** For every texel: the triangle that covers it (-1 for none) and its first two barycentric weights. */
export interface UvMap {
  size: number
  triangle: Int32Array
  b0: Float32Array
  b1: Float32Array
}

/** Rasterises a mesh in texture space. UVs use the OpenGL convention (v = 0 at the bottom). */
export function rasterUv(uvs: ArrayLike<number>, indices: ArrayLike<number>, size: number): UvMap {
  const xy = new Float32Array(uvs.length)
  for (let i = 0; i < uvs.length; i += 2) {
    xy[i] = uvs[i] * size
    xy[i + 1] = (1 - uvs[i + 1]) * size
  }
  const map: UvMap = {
    size,
    triangle: new Int32Array(size * size).fill(-1),
    b0: new Float32Array(size * size),
    b1: new Float32Array(size * size),
  }
  rasterTriangles(xy, 2, indices, size, size, (pixel, t, b0, b1) => {
    map.triangle[pixel] = t
    map.b0[pixel] = b0
    map.b1[pixel] = b1
  })
  return map
}
