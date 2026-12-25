/** Turns what the photo shows (surface depth, outline) into plane constraints on the points of a mesh. */
import { distanceTo, gaussianBlur, samplePlane, type Plane } from '@/core/image'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import type { View } from '@/photo/types'
import type { Edges } from './edges'
import type { Planes } from './register'
import type { MeasuredSurface } from './surface'

/** Measured depth and directions averaged over about the size of a mesh cell, with the trust in each pixel. */
export interface Target {
  camera: PhotoCamera
  size: number
  depth: Float32Array
  normals: Float32Array
  trust: Float32Array
}

/**
 * Averages a measured surface over `radius` metres. Pixels only average with neighbours on the same surface.
 * `trust` is 0 to 1 per pixel of the view.
 */
export function targetOf({ camera, depth, view }: MeasuredSurface, trust: Plane, radius: number): Target {
  const { size, normals } = view
  let mean = 0
  let count = 0
  for (const d of depth.data)
    if (d > 0) {
      mean += d
      count++
    }
  const step = Math.max(1, Math.round((radius * camera.focal) / (mean / Math.max(1, count))))
  const s = Math.floor(size / step)
  const out: Target = {
    camera: { width: s, height: s, focal: camera.focal / step, cx: camera.cx / step, cy: camera.cy / step },
    size: s,
    depth: new Float32Array(s * s),
    normals: new Float32Array(s * s * 3),
    trust: new Float32Array(s * s),
  }
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      // the depth at the middle decides which surface this cell belongs to
      const middle = depth.data[(y * step + (step >> 1)) * size + x * step + (step >> 1)]
      if (!(middle > 0)) continue
      let d = 0
      let n = 0
      let w = 0
      const at = (y * s + x) * 3
      for (let v = y * step; v < (y + 1) * step; v++)
        for (let u = x * step; u < (x + 1) * step; u++) {
          const i = v * size + u
          const z = depth.data[i]
          if (!(z > 0) || Math.abs(z - middle) > 0.012) continue
          d += z
          n++
          w += trust.data[i]
          for (let c = 0; c < 3; c++) out.normals[at + c] += normals.data[i * 3 + c]
        }
      const l = Math.hypot(out.normals[at], out.normals[at + 1], out.normals[at + 2]) || 1
      for (let c = 0; c < 3; c++) out.normals[at + c] /= l
      out.depth[y * s + x] = d / n
      out.trust[y * s + x] = w / (step * step)
    }
  return out
}

export interface SurfaceOptions {
  /** Farthest distance in metres between a point and the surface it is matched with. */
  reach: number
  /** Overall weight; 1 lets a point count with its own area. */
  weight: number
}

/**
 * Matches every visible point with the measured surface behind the same pixel and asks it to lie on the
 * tangent plane there. Returns the number of matches.
 */
export function matchSurface(planes: Planes, target: Target, points: Float32Array, normals: Float32Array, triangles: ArrayLike<number>, edges: Edges, { reach, weight }: SurfaceOptions, share?: ArrayLike<number>): number {
  const { camera, size, depth, trust } = target
  const view = projectPoints(camera, points)
  const { inverse } = renderDepth(view, triangles, size, size)
  let matches = 0
  for (let i = 0; i < points.length / 3; i++) {
    if (share && share[i] <= 0) continue
    const x = view[i * 3]
    const y = view[i * 3 + 1]
    if (!(x >= 0.5 && y >= 0.5 && x < size - 0.5 && y < size - 0.5)) continue
    const p = (Math.floor(y) * size + Math.floor(x)) | 0
    const d = depth[p]
    const w = trust[p]
    if (!(d > 0) || w < 0.05) continue
    const own = 1 / view[i * 3 + 2]
    const front = inverse.data[p]
    // hidden behind another part of the same mesh
    if (front > 0 && own > 1 / front + 0.012) continue
    const px = points[i * 3]
    const py = points[i * 3 + 1]
    const pz = points[i * 3 + 2]
    const l = Math.hypot(px, py, pz)
    const facing = -(normals[i * 3] * px + normals[i * 3 + 1] * py + normals[i * 3 + 2] * pz) / l
    if (facing < 0.08) continue
    const gap = Math.abs(own - d)
    if (gap > reach) continue
    const nx = target.normals[p * 3]
    const ny = target.normals[p * 3 + 1]
    const nz = target.normals[p * 3 + 2]
    const agree = nx * normals[i * 3] + ny * normals[i * 3 + 1] + nz * normals[i * 3 + 2]
    if (agree < 0.25) continue
    // depth of the tangent plane of this pixel at the point's exact place in the image
    const rx = (Math.floor(x) + 0.5 - camera.cx) / camera.focal
    const ry = -(Math.floor(y) + 0.5 - camera.cy) / camera.focal
    const offset = (nx * rx + ny * ry - nz) * d
    const head = Math.max(0, -(nx * rx + ny * ry - nz)) / Math.hypot(rx, ry, 1)
    planes.vertex(i, nx, ny, nz, offset, weight * edges.area[i] * w * Math.min(1, facing * 1.6) * Math.min(1, head * 2) * (share ? share[i] : 1) * (1 - 0.6 * (gap / reach) ** 2))
    matches++
  }
  return matches
}

/** Distance to the outline in pixels: negative inside, positive outside. */
export function signedDistance(mask: Plane): Plane {
  const outside = distanceTo(mask, 0.5)
  const inside = distanceTo({ ...mask, data: mask.data.map((a) => 1 - a) }, 0.5)
  return { ...mask, data: outside.data.map((d, i) => (d > 0 ? d - 0.5 : 0.5 - inside.data[i])) }
}

/** One point of the person's outline. */
export interface OutlinePoint {
  /** Pixels of the view. */
  x: number
  y: number
  /** Outward direction in the image. */
  nx: number
  ny: number
  /** What lies just inside: index into MATERIALS. */
  material: number
}

/** Evenly spaced points on the outline with sub-pixel accuracy. The photo's own border is left out. */
export function outlineOf({ view, materials }: Pick<MeasuredSurface, 'view' | 'materials'>, mask: Plane, photo: { width: number; height: number }, step = 3): OutlinePoint[] {
  const { size, crop } = view
  const d = gaussianBlur(signedDistance(mask), 1.5).data
  const scale = (2 * crop.half) / size
  const out: OutlinePoint[] = []
  for (let y = 4; y < size - 4; y++)
    for (let x = 4; x < size - 4; x++) {
      if ((x + y) % step !== 0) continue
      const i = y * size + x
      if (!(d[i] <= 0 && d[i] > -1)) continue
      const gx = d[i + 2] - d[i - 2]
      const gy = d[i + 2 * size] - d[i - 2 * size]
      const l = Math.hypot(gx, gy)
      if (l < 1.5) continue
      const nx = gx / l
      const ny = gy / l
      const px = crop.cx - crop.half + (x + 0.5) * scale
      const py = crop.cy - crop.half + (y + 0.5) * scale
      if (px < 4 || py < 4 || px > photo.width - 4 || py > photo.height - 4) continue
      let material = 0
      for (let k = 4; k < 9 && !material; k++) material = materials[Math.round(y - ny * k) * size + Math.round(x - nx * k)] ?? 0
      out.push({ x: x + 0.5 - nx * d[i], y: y + 0.5 - ny * d[i], nx, ny, material })
    }
  return out
}

export interface OutlineLink {
  point: OutlinePoint
  vertex: number
  /** Unit normal of the plane through the camera and the outline's tangent; its offset is 0. */
  nx: number
  ny: number
  nz: number
  /** How far the vertex has to move outwards, in metres. */
  gap: number
}

/** Finds the point on the mesh's own contour that belongs to every outline point. `reach` is in metres. */
export function linkOutline(outline: OutlinePoint[], camera: PhotoCamera, points: Float32Array, normals: Float32Array, triangles: ArrayLike<number>, reach: number, accept: (material: number, vertex: number) => boolean): OutlineLink[] {
  const size = camera.width
  const view = projectPoints(camera, points)
  const { inverse } = renderDepth(view, triangles, size, size)
  const depthInside = distanceTo({ width: size, height: size, data: inverse.data.map((v) => (v > 0 ? 0 : 1)) }, 0.5)
  let depth = 0
  let count = 0
  const cell = 16
  const grid = new Map<number, number[]>()
  for (let i = 0; i < points.length / 3; i++) {
    const inv = view[i * 3 + 2]
    if (inv <= 0) continue
    depth += 1 / inv
    count++
    const x = view[i * 3]
    const y = view[i * 3 + 1]
    if (x < 0 || y < 0 || x >= size || y >= size) continue
    // only points close to the rim of the mesh's own picture can form its contour
    if (samplePlane(depthInside, x, y) > 5) continue
    const key = Math.floor(y / cell) * 4096 + Math.floor(x / cell)
    const list = grid.get(key)
    if (list) list.push(i)
    else grid.set(key, [i])
  }
  const scale = (camera.focal * count) / Math.max(1e-6, depth)
  const limit = reach * scale
  const cells = Math.ceil(limit / cell)
  const links: OutlineLink[] = []
  for (const point of outline) {
    let best = limit
    let vertex = -1
    const gx = Math.floor(point.x / cell)
    const gy = Math.floor(point.y / cell)
    for (let j = gy - cells; j <= gy + cells; j++)
      for (let i = gx - cells; i <= gx + cells; i++)
        for (const v of grid.get(j * 4096 + i) ?? []) {
          const turn = normals[v * 3] * point.nx - normals[v * 3 + 1] * point.ny
          if (turn < 0.45 || !accept(point.material, v)) continue
          const dx = view[v * 3] - point.x
          const dy = view[v * 3 + 1] - point.y
          const along = dx * point.nx + dy * point.ny
          const across = dx * point.ny - dy * point.nx
          const d = Math.hypot(along, across * 1.8)
          if (d < best) {
            best = d
            vertex = v
          }
        }
    if (vertex < 0) continue
    const nx = camera.focal * point.nx
    const ny = -camera.focal * point.ny
    const nz = -(point.nx * (camera.cx - point.x) + point.ny * (camera.cy - point.y))
    const l = Math.hypot(nx, ny, nz)
    const gap = -(nx * points[vertex * 3] + ny * points[vertex * 3 + 1] + nz * points[vertex * 3 + 2]) / l
    links.push({ point, vertex, nx: nx / l, ny: ny / l, nz: nz / l, gap })
  }
  return links
}

/** The part of a view that shows the photo, in pixels of the view: left, top, right, bottom. A square around a person can reach beyond the photo. */
export function photoIn({ crop, size }: Pick<View, 'crop' | 'size'>, photo: { width: number; height: number }): [number, number, number, number] {
  const scale = size / (2 * crop.half)
  const [x, y] = [(crop.half - crop.cx) * scale, (crop.half - crop.cy) * scale]
  return [x, y, x + photo.width * scale, y + photo.height * scale]
}

/**
 * Pulls visible points that project outside the person back to the outline, so that nothing takes on the
 * colour of the background. `margin` is in pixels of the view. Nobody knows what is beyond the edge of the photo, `within`.
 */
export function pullInside(planes: Planes, signed: Plane, camera: PhotoCamera, points: Float32Array, edges: Edges, within: ReturnType<typeof photoIn>, weight: number, margin = 0.5, share?: ArrayLike<number>): number {
  const { width: size, data: d } = signed
  const [left, top, right, bottom] = [Math.max(3, within[0] + 2), Math.max(3, within[1] + 2), Math.min(size - 3, within[2] - 2), Math.min(size - 3, within[3] - 2)]
  let count = 0
  for (let i = 0; i < points.length / 3; i++) {
    if (share && share[i] <= 0) continue
    const inv = -1 / points[i * 3 + 2]
    const x = camera.cx + camera.focal * points[i * 3] * inv
    const y = camera.cy - camera.focal * points[i * 3 + 1] * inv
    if (!(x > left && y > top && x < right && y < bottom)) continue
    const out = samplePlane(signed, x, y) + margin
    if (out <= 0) continue
    const j = Math.floor(y) * size + Math.floor(x)
    const gx = d[j + 2] - d[j - 2]
    const gy = d[j + 2 * size] - d[j - 2 * size]
    const l = Math.hypot(gx, gy)
    if (l < 1) continue
    const ox = x - (gx / l) * out
    const oy = y - (gy / l) * out
    const nx = (camera.focal * gx) / l
    const ny = (-camera.focal * gy) / l
    const nz = -((gx / l) * (camera.cx - ox) + (gy / l) * (camera.cy - oy))
    const n = Math.hypot(nx, ny, nz)
    planes.vertex(i, nx / n, ny / n, nz / n, 0, weight * edges.area[i] * (share ? share[i] : 1))
    count++
  }
  return count
}
