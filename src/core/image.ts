/**
 * CPU image routines for the photo pipeline. They run in a Web Worker and in Node tests, so nothing
 * here touches the DOM. Origin is the top-left pixel; pixel centres are at +0.5.
 */

/** Single-channel float image. */
export interface Plane {
  width: number
  height: number
  data: Float32Array
}

/** Interleaved RGBA, 8 bit, sRGB encoded, straight alpha (the layout of canvas ImageData). */
export interface Rgba {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** Interleaved float image with a fixed channel count. Colours are linear unless stated otherwise. */
export interface FloatImage {
  width: number
  height: number
  channels: number
  data: Float32Array
}

export const plane = (width: number, height: number, fill = 0): Plane => {
  const data = new Float32Array(width * height)
  if (fill !== 0) data.fill(fill)
  return { width, height, data }
}

export const rgba = (width: number, height: number): Rgba => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4),
})

export const floatImage = (width: number, height: number, channels: number): FloatImage => ({
  width,
  height,
  channels,
  data: new Float32Array(width * height * channels),
})

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255))

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
}

/** Fast lookup for 8-bit sRGB values. */
export function byteToLinear(v: number): number {
  return SRGB_TO_LINEAR[v]
}

/** Linear RGB to CIE Lab (D65). */
export function linearToLab(r: number, g: number, b: number): [number, number, number] {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  const fx = f(x)
  const fy = f(y)
  const fz = f(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** CIE Lab (D65) to linear RGB. Values may fall outside 0..1. */
export function labToLinear(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const inv = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27))
  const x = inv(fx) * 0.95047
  const y = l > 8 ? fy ** 3 : l / (24389 / 27)
  const z = inv(fz) * 1.08883
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ]
}

/** Rec. 709 luminance of a linear colour. */
export function luminance(r: number, g: number, b: number): number {
  return 0.2126729 * r + 0.7151522 * g + 0.072175 * b
}

/** Bilinear sample at continuous pixel coordinates, clamped at the border. */
export function samplePlane(p: Plane, x: number, y: number): number {
  const { width: w, height: h, data } = p
  const fx = Math.min(Math.max(x - 0.5, 0), w - 1)
  const fy = Math.min(Math.max(y - 0.5, 0), h - 1)
  const x0 = fx | 0
  const y0 = fy | 0
  const x1 = x0 + 1 < w ? x0 + 1 : x0
  const y1 = y0 + 1 < h ? y0 + 1 : y0
  const tx = fx - x0
  const ty = fy - y0
  const top = data[y0 * w + x0] * (1 - tx) + data[y0 * w + x1] * tx
  const bottom = data[y1 * w + x0] * (1 - tx) + data[y1 * w + x1] * tx
  return top * (1 - ty) + bottom * ty
}

/** Bilinear sample of an sRGB image in linear light. Writes r, g, b to out. */
export function sampleLinear(image: Rgba, x: number, y: number, out: Float32Array | number[], offset = 0): void {
  const { width: w, height: h, data } = image
  const fx = Math.min(Math.max(x - 0.5, 0), w - 1)
  const fy = Math.min(Math.max(y - 0.5, 0), h - 1)
  const x0 = fx | 0
  const y0 = fy | 0
  const x1 = x0 + 1 < w ? x0 + 1 : x0
  const y1 = y0 + 1 < h ? y0 + 1 : y0
  const tx = fx - x0
  const ty = fy - y0
  const a = (y0 * w + x0) * 4
  const b = (y0 * w + x1) * 4
  const c = (y1 * w + x0) * 4
  const d = (y1 * w + x1) * 4
  for (let k = 0; k < 3; k++) {
    const top = SRGB_TO_LINEAR[data[a + k]] * (1 - tx) + SRGB_TO_LINEAR[data[b + k]] * tx
    const bottom = SRGB_TO_LINEAR[data[c + k]] * (1 - tx) + SRGB_TO_LINEAR[data[d + k]] * tx
    out[offset + k] = top * (1 - ty) + bottom * ty
  }
}

/** Area-average downscale or bilinear upscale. */
export function resizePlane(src: Plane, width: number, height: number): Plane {
  const out = plane(width, height)
  const sx = src.width / width
  const sy = src.height / height
  if (sx <= 1 && sy <= 1) {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) out.data[y * width + x] = samplePlane(src, (x + 0.5) * sx, (y + 0.5) * sy)
    return out
  }
  for (let y = 0; y < height; y++) {
    const y0 = y * sy
    const y1 = Math.min((y + 1) * sy, src.height)
    for (let x = 0; x < width; x++) {
      const x0 = x * sx
      const x1 = Math.min((x + 1) * sx, src.width)
      let sum = 0
      let area = 0
      for (let j = Math.floor(y0); j < Math.ceil(y1); j++) {
        const wy = Math.min(j + 1, y1) - Math.max(j, y0)
        for (let i = Math.floor(x0); i < Math.ceil(x1); i++) {
          const wa = wy * (Math.min(i + 1, x1) - Math.max(i, x0))
          sum += wa * src.data[j * src.width + i]
          area += wa
        }
      }
      out.data[y * width + x] = area > 0 ? sum / area : 0
    }
  }
  return out
}

/** Mean filter with a (2r+1) square window that shrinks at the borders. Runs in constant time per pixel. */
export function boxBlur(src: Plane, radius: number): Plane {
  const { width: w, height: h } = src
  const r = Math.max(0, Math.round(radius))
  if (r === 0) return { width: w, height: h, data: src.data.slice() }
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const o = y * w
    let sum = 0
    let count = 0
    for (let x = 0; x <= Math.min(r, w - 1); x++) {
      sum += src.data[o + x]
      count++
    }
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum / count
      if (x + r + 1 < w) {
        sum += src.data[o + x + r + 1]
        count++
      }
      if (x - r >= 0) {
        sum -= src.data[o + x - r]
        count--
      }
    }
  }
  const sums = new Float64Array(w)
  let rows = 0
  for (let y = 0; y <= Math.min(r, h - 1); y++) {
    for (let x = 0; x < w; x++) sums[x] += tmp[y * w + x]
    rows++
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) out[y * w + x] = sums[x] / rows
    if (y + r + 1 < h) {
      for (let x = 0; x < w; x++) sums[x] += tmp[(y + r + 1) * w + x]
      rows++
    }
    if (y - r >= 0) {
      for (let x = 0; x < w; x++) sums[x] -= tmp[(y - r) * w + x]
      rows--
    }
  }
  return { width: w, height: h, data: out }
}

/** Gaussian blur approximated by three box passes. */
export function gaussianBlur(src: Plane, sigma: number): Plane {
  if (sigma < 0.3) return { width: src.width, height: src.height, data: src.data.slice() }
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1)
  let lower = Math.floor(ideal)
  if (lower % 2 === 0) lower--
  const m = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4))
  let out = src
  for (let i = 0; i < 3; i++) out = boxBlur(out, ((i < m ? lower : lower + 2) - 1) / 2)
  return out
}

/** Greyscale dilation (radius > 0) or erosion (radius < 0) with a square window. */
export function morph(src: Plane, radius: number): Plane {
  const r = Math.abs(Math.round(radius))
  if (r === 0) return { width: src.width, height: src.height, data: src.data.slice() }
  const pick = radius > 0 ? Math.max : Math.min
  const { width: w, height: h } = src
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = src.data[y * w + x]
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = pick(v, src.data[y * w + k])
      tmp[y * w + x] = v
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = tmp[y * w + x]
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = pick(v, tmp[k * w + x])
      out[y * w + x] = v
    }
  return { width: w, height: h, data: out }
}

export interface Component {
  id: number
  area: number
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** 4-connected components of pixels whose value is above the threshold, largest first. Label 0 is background. */
export function components(src: Plane, threshold = 0.5): { labels: Int32Array; list: Component[] } {
  const { width: w, height: h, data } = src
  const labels = new Int32Array(w * h)
  const list: Component[] = []
  const stack = new Int32Array(w * h)
  let top = 0
  const visit = (i: number, id: number) => {
    if (labels[i] !== 0 || !(data[i] > threshold)) return
    labels[i] = id
    stack[top++] = i
  }
  for (let start = 0; start < data.length; start++) {
    if (labels[start] !== 0 || !(data[start] > threshold)) continue
    const c: Component = { id: list.length + 1, area: 0, minX: w, minY: h, maxX: 0, maxY: 0 }
    visit(start, c.id)
    while (top > 0) {
      const i = stack[--top]
      const x = i % w
      const y = (i / w) | 0
      c.area++
      if (x < c.minX) c.minX = x
      if (x > c.maxX) c.maxX = x
      if (y < c.minY) c.minY = y
      if (y > c.maxY) c.maxY = y
      if (x > 0) visit(i - 1, c.id)
      if (x < w - 1) visit(i + 1, c.id)
      if (y > 0) visit(i - w, c.id)
      if (y < h - 1) visit(i + w, c.id)
    }
    list.push(c)
  }
  list.sort((a, b) => b.area - a.area)
  return { labels, list }
}

/** Exact Euclidean distance (in pixels) to the nearest pixel above the threshold. */
export function distanceTo(src: Plane, threshold = 0.5): Plane {
  const { width: w, height: h } = src
  const far = 1e12
  const f = new Float64Array(w * h)
  for (let i = 0; i < f.length; i++) f[i] = src.data[i] > threshold ? 0 : far
  const n = Math.max(w, h)
  const line = new Float64Array(n)
  const v = new Int32Array(n)
  const z = new Float64Array(n + 1)
  const pass = (length: number, read: (i: number) => number, write: (i: number, d: number) => void) => {
    let k = 0
    v[0] = 0
    z[0] = -Infinity
    z[1] = Infinity
    for (let q = 0; q < length; q++) line[q] = read(q)
    for (let q = 1; q < length; q++) {
      let s = (line[q] + q * q - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
      while (s <= z[k]) {
        k--
        s = (line[q] + q * q - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
      }
      k++
      v[k] = q
      z[k] = s
      z[k + 1] = Infinity
    }
    k = 0
    for (let q = 0; q < length; q++) {
      while (z[k + 1] < q) k++
      write(q, (q - v[k]) * (q - v[k]) + line[v[k]])
    }
  }
  for (let x = 0; x < w; x++) pass(h, (i) => f[i * w + x], (i, d) => (f[i * w + x] = d))
  for (let y = 0; y < h; y++) pass(w, (i) => f[y * w + i], (i, d) => (f[y * w + i] = d))
  const out = plane(w, h)
  for (let i = 0; i < f.length; i++) out.data[i] = Math.sqrt(f[i])
  return out
}

/**
 * Fills pixels of low weight from their surroundings (pull-push pyramid). Pixels with weight one keep
 * their value; the image is modified in place and every pixel ends up defined if any weight is above zero.
 */
export function pullPush(image: FloatImage, weight: Plane): void {
  const { width: w, height: h, channels: c } = image
  if (w <= 1 && h <= 1) return
  const hw = Math.max(1, (w + 1) >> 1)
  const hh = Math.max(1, (h + 1) >> 1)
  const half = floatImage(hw, hh, c)
  const halfWeight = plane(hw, hh)
  let holes = false
  for (let y = 0; y < hh; y++)
    for (let x = 0; x < hw; x++) {
      let total = 0
      const o = (y * hw + x) * c
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < 2; i++) {
          const px = x * 2 + i
          const py = y * 2 + j
          if (px >= w || py >= h) continue
          const wt = weight.data[py * w + px]
          if (wt < 1) holes = true
          total += wt
          for (let k = 0; k < c; k++) half.data[o + k] += wt * image.data[(py * w + px) * c + k]
        }
      if (total > 0) for (let k = 0; k < c; k++) half.data[o + k] /= total
      halfWeight.data[y * hw + x] = Math.min(1, total)
    }
  if (!holes) return
  pullPush(half, halfWeight)
  for (let y = 0; y < h; y++) {
    const fy = Math.min(Math.max((y + 0.5) / 2 - 0.5, 0), hh - 1)
    const y0 = fy | 0
    const y1 = Math.min(y0 + 1, hh - 1)
    const ty = fy - y0
    for (let x = 0; x < w; x++) {
      const wt = Math.min(1, weight.data[y * w + x])
      if (wt >= 1) continue
      const fx = Math.min(Math.max((x + 0.5) / 2 - 0.5, 0), hw - 1)
      const x0 = fx | 0
      const x1 = Math.min(x0 + 1, hw - 1)
      const tx = fx - x0
      const o = (y * w + x) * c
      for (let k = 0; k < c; k++) {
        const top = half.data[(y0 * hw + x0) * c + k] * (1 - tx) + half.data[(y0 * hw + x1) * c + k] * tx
        const bottom = half.data[(y1 * hw + x0) * c + k] * (1 - tx) + half.data[(y1 * hw + x1) * c + k] * tx
        image.data[o + k] = image.data[o + k] * wt + (top * (1 - ty) + bottom * ty) * (1 - wt)
      }
    }
  }
}

/** Value below which the given fraction of samples lies. Sorts a copy. */
export function percentile(values: ArrayLike<number>, fraction: number): number {
  if (values.length === 0) return NaN
  const sorted = Float64Array.from(values).sort()
  const at = clampIndex(fraction * (sorted.length - 1), sorted.length)
  const lo = Math.floor(at)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo)
}

function clampIndex(v: number, n: number): number {
  return Math.min(Math.max(v, 0), n - 1)
}

/** Mean over a square window, with the window cut at the borders. Runs in constant time per pixel. */
function boxMean(src: Float32Array, w: number, h: number, r: number, out: Float32Array, scratch: Float32Array): void {
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    for (let x = 0; x < Math.min(r, w); x++) sum += src[row + x]
    for (let x = 0; x < w; x++) {
      if (x + r < w) sum += src[row + x + r]
      if (x - r - 1 >= 0) sum -= src[row + x - r - 1]
      scratch[row + x] = sum / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1)
    }
  }
  const column = new Float64Array(w)
  for (let y = 0; y < Math.min(r, h); y++) for (let x = 0; x < w; x++) column[x] += scratch[y * w + x]
  for (let y = 0; y < h; y++) {
    if (y + r < h) for (let x = 0; x < w; x++) column[x] += scratch[(y + r) * w + x]
    if (y - r - 1 >= 0) for (let x = 0; x < w; x++) column[x] -= scratch[(y - r - 1) * w + x]
    const n = Math.min(h - 1, y + r) - Math.max(0, y - r) + 1
    for (let x = 0; x < w; x++) out[y * w + x] = column[x] / n
  }
}

/**
 * Colour-guided filter (He et al.): makes coarse masks follow the edges of the photo. The planes must have
 * the size of the guide and are replaced in place. A smaller eps follows weaker edges.
 */
export function guidedFilter(guide: Rgba, planes: Plane[], radius: number, eps: number): void {
  const { width: w, height: h } = guide
  const n = w * h
  const scratch = new Float32Array(n)
  const mean = (src: Float32Array) => {
    const out = new Float32Array(n)
    boxMean(src, w, h, radius, out, scratch)
    return out
  }
  const channel = (c: number) => {
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) out[i] = guide.data[i * 4 + c] / 255
    return out
  }
  const I = [channel(0), channel(1), channel(2)]
  const mI = I.map(mean)
  const product = new Float32Array(n)
  const covariance = (a: Float32Array, b: Float32Array, ma: Float32Array, mb: Float32Array) => {
    for (let i = 0; i < n; i++) product[i] = a[i] * b[i]
    const out = mean(product)
    for (let i = 0; i < n; i++) out[i] -= ma[i] * mb[i]
    return out
  }
  const rr = covariance(I[0], I[0], mI[0], mI[0])
  const rg = covariance(I[0], I[1], mI[0], mI[1])
  const rb = covariance(I[0], I[2], mI[0], mI[2])
  const gg = covariance(I[1], I[1], mI[1], mI[1])
  const gb = covariance(I[1], I[2], mI[1], mI[2])
  const bb = covariance(I[2], I[2], mI[2], mI[2])
  for (const p of planes) {
    const mp = mean(p.data)
    const cov = I.map((c, k) => covariance(c, p.data, mI[k], mp))
    const a = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
    const b = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const xx = rr[i] + eps
      const yy = gg[i] + eps
      const zz = bb[i] + eps
      const xy = rg[i]
      const xz = rb[i]
      const yz = gb[i]
      const c00 = yy * zz - yz * yz
      const c01 = xz * yz - xy * zz
      const c02 = xy * yz - xz * yy
      const det = xx * c00 + xy * c01 + xz * c02
      const u = cov[0][i]
      const v = cov[1][i]
      const t = cov[2][i]
      a[0][i] = (c00 * u + c01 * v + c02 * t) / det
      a[1][i] = (c01 * u + (xx * zz - xz * xz) * v + (xy * xz - xx * yz) * t) / det
      a[2][i] = (c02 * u + (xy * xz - xx * yz) * v + (xx * yy - xy * xy) * t) / det
      b[i] = mp[i] - a[0][i] * mI[0][i] - a[1][i] * mI[1][i] - a[2][i] * mI[2][i]
    }
    const [ar, ag, ab] = a.map(mean)
    const mb = mean(b)
    for (let i = 0; i < n; i++) p.data[i] = ar[i] * I[0][i] + ag[i] * I[1][i] + ab[i] * I[2][i] + mb[i]
  }
}
