import type { PosePoint } from './types'

/** Photo pixels per metre at the person's distance, from limbs seen side-on. */
export function pixelsPerMetre(pose: PosePoint[]): number {
  const pairs = [[11, 23], [12, 24], [11, 12], [23, 25], [24, 26], [25, 27], [26, 28], [11, 13], [12, 14], [13, 15], [14, 16]]
  const ratios = pairs
    .map(([a, b]) => {
      const p = pose[a]
      const q = pose[b]
      const flat = Math.hypot(p.world[0] - q.world[0], p.world[1] - q.world[1])
      return { ratio: Math.hypot(p.x - q.x, p.y - q.y) / flat, weight: flat * Math.min(p.visibility, q.visibility) }
    })
    .filter((r) => r.weight > 0.05 && Number.isFinite(r.ratio))
    .sort((a, b) => a.ratio - b.ratio)
  const half = ratios.reduce((s, r) => s + r.weight, 0) / 2
  let sum = 0
  for (const r of ratios) if ((sum += r.weight) >= half) return r.ratio
  return Math.max(...pose.map((p) => p.y)) - Math.min(...pose.map((p) => p.y))
}
