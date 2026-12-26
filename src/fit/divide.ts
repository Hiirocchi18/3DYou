/**
 * Tells two cloths in the picture apart: by their colours, and by walks through it that hardly cross from one cloth to another.
 */
/** Groups of colours in the clothes of a person. */
export const COLOURS = 14

export function histograms(groups: Uint8Array, member: Int8Array, pieces: number): Float64Array[] {
  const out = Array.from({ length: pieces }, () => new Float64Array(COLOURS).fill(0.5))
  const total = new Float64Array(pieces).fill(COLOURS * 0.5)
  for (let k = 0; k < member.length; k++)
    if (member[k] >= 0) {
      out[member[k]][groups[k]]++
      total[member[k]]++
    }
  return out.map((h, g) => h.map((v) => v / total[g]))
}

/** How much two shares of colours have in common, 0 to 1. */
export const alike = (a: Float64Array, b: Float64Array) => a.reduce((s, v, g) => s + Math.sqrt(v * b[g]), 0)

/** Difference (Lab, lightness counts less) of the middle colours of two cloths that nobody takes for one, how far most of each keep to theirs, and that share. */
const UNLIKE = 32
const CLOSE = 18
const MOST = 0.62

/** Whether most of what must be 0 has one plain colour and most of what must be 1 a very different one, whatever a scarf or a belt adds to either. */
export function plainlyTwo(must: number[], pixels: number[], lab: Float32Array): boolean {
  const apart = (i: number, c: number[]) => Math.hypot(0.6 * (lab[i * 3] - c[0]), lab[i * 3 + 1] - c[1], lab[i * 3 + 2] - c[2])
  const middles = [0, 1].map((g) => {
    const mine = pixels.filter((_, k) => must[k] === g)
    if (mine.length < 60) return null
    const middle = [0, 1, 2].map((c) => mine.map((i) => lab[i * 3 + c]).sort((a, b) => a - b)[mine.length >> 1])
    return mine.filter((i) => apart(i, middle) < CLOSE).length > MOST * mine.length ? middle : null
  })
  const [a, b] = middles
  return !!a && !!b && Math.hypot(0.6 * (a[0] - b[0]), a[1] - b[1], a[2] - b[2]) > UNLIKE
}

/**
 * Divides pixels that must be 0 or 1 and those that may be either (2); -1 stays out. Returns null when the colours of
 * both kinds are more alike than `most`, or when one kind is missing.
 */
export function divide(must: number[], most: number, groups: Uint8Array, pixels: number[], size: number, lab: Float32Array): Int8Array | null {
  const mine: number[] = []
  must.forEach((g, k) => {
    if (g >= 0) mine.push(k)
  })
  const seed = Int8Array.from(mine, (k) => (must[k] === 2 ? -1 : must[k]))
  if ([0, 1].some((g) => seed.filter((s) => s === g).length < 60)) return null
  const own = Uint8Array.from(mine, (k) => groups[k])
  const [a, b] = histograms(own, seed, 2)
  if (alike(a, b) > most) return null
  const places = mine.map((k) => pixels[k])
  const here = new Int32Array(size * size).fill(-1)
  places.forEach((i, k) => (here[i] = k))
  const side = walk(places, here, size, lab, seed, [0, 1], (k, g) => 0.002 + (g ? b : a)[own[k]])
  const out = new Int8Array(must.length).fill(-1)
  mine.forEach((k, j) => (out[k] = side[j]))
  return out
}

/** Chance that a walk from each pixel first reaches the seeds of each piece. Returns the likeliest piece per pixel. */
export function walk(pixels: number[], at: Int32Array, size: number, lab: Float32Array, seed: Int8Array, labels: number[], prior: (k: number, g: number) => number): Uint8Array {
  const n = pixels.length
  const steps = [1, size, size + 1, size - 1]
  const to = new Int32Array(n * 4).fill(-1)
  const weight = new Float32Array(n * 4)
  const diagonal = new Float64Array(n)
  const PRIOR = 0.004
  pixels.forEach((i, k) => {
    for (let d = 0; d < 4; d++) {
      const j = at[i + steps[d]]
      if (j === undefined || j < 0) continue
      const o = pixels[j] * 3
      const e = (lab[i * 3] - lab[o]) ** 2 + (lab[i * 3 + 1] - lab[o + 1]) ** 2 + (lab[i * 3 + 2] - lab[o + 2]) ** 2
      const w = (Math.exp(-e / (2 * 5 * 5)) + 1e-4) * (d > 1 ? 0.5 : 1)
      to[k * 4 + d] = j
      weight[k * 4 + d] = w
      diagonal[k] += w
      diagonal[j] += w
    }
  })
  const own = labels.map((g) => Float64Array.from({ length: n }, (_, k) => (PRIOR * prior(k, g)) / labels.reduce((s, h) => s + prior(k, h), 0)))
  const fixed = Uint8Array.from(seed, (s) => (s >= 0 ? 1 : 0))
  for (let k = 0; k < n; k++) diagonal[k] += PRIOR + 1e-9
  const apply = (x: Float64Array, out: Float64Array) => {
    for (let k = 0; k < n; k++) out[k] = diagonal[k] * x[k]
    for (let k = 0; k < n; k++)
      for (let d = 0; d < 4; d++) {
        const j = to[k * 4 + d]
        if (j < 0) continue
        const w = weight[k * 4 + d]
        out[k] -= w * x[j]
        out[j] -= w * x[k]
      }
  }
  const chance = labels.map((g, l) => {
    const x = Float64Array.from(seed, (s) => (s === g ? 1 : s >= 0 ? 0 : 0.5))
    const q = new Float64Array(n)
    apply(x, q)
    const r = new Float64Array(n)
    const p = new Float64Array(n)
    let rz = 0
    for (let k = 0; k < n; k++) {
      if (fixed[k]) continue
      r[k] = own[l][k] - q[k]
      p[k] = r[k] / diagonal[k]
      rz += r[k] * p[k]
    }
    const goal = rz * 1e-8
    for (let it = 0; it < 500 && rz > goal && rz > 1e-14; it++) {
      apply(p, q)
      let pq = 0
      for (let k = 0; k < n; k++) if (!fixed[k]) pq += p[k] * q[k]
      const alpha = rz / pq
      let next = 0
      for (let k = 0; k < n; k++) {
        if (fixed[k]) continue
        x[k] += alpha * p[k]
        r[k] -= alpha * q[k]
        next += (r[k] * r[k]) / diagonal[k]
      }
      const beta = next / rz
      rz = next
      for (let k = 0; k < n; k++) p[k] = fixed[k] ? 0 : r[k] / diagonal[k] + beta * p[k]
    }
    return x
  })
  return Uint8Array.from({ length: n }, (_, k) => {
    let g = 0
    for (let l = 1; l < labels.length; l++) if (chance[l][k] > chance[g][k]) g = l
    return labels[g]
  })
}
