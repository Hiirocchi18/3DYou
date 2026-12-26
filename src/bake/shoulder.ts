/**
 * Where a sleeve begins it is one cloth with the trunk, and the photo shows both side by side. Only further down does the arm hang in
 * front of the trunk and hide it.
 */
import { distanceTo } from '@/core/image'
import type { Roll } from './unroll'

/** Share of the height of an armhole above which cloth beside it belongs to the shoulder, and how far that reaches, in cells. */
const UPPER = 0.75
const REACH = 45

/** The cells of the trunk around the upper part of its armholes. */
export function shoulderOf({ columns: W, rows: H, triangle }: Pick<Roll, 'columns' | 'rows' | 'triangle'>): Uint8Array {
  const hole = new Float32Array(W * H)
  // an armhole has cloth above it, while the neck and the hem reach the ends of the roll
  for (let c = 0; c < W; c++) {
    let above = false
    let from = -1
    for (let r = 0; r < H; r++) {
      if (triangle[r * W + c] < 0) {
        if (above && from < 0) from = r
        continue
      }
      if (from >= 0) for (let q = from; q < r; q++) hole[q * W + c] = 1
      above = true
      from = -1
    }
  }
  let [top, end] = [H, -1]
  for (let r = 0; r < H; r++) {
    let wide = 0
    for (let c = 0; c < W; c++) wide += hole[r * W + c]
    if (wide < 8) continue
    top = Math.min(top, r)
    end = r
  }
  const out = new Uint8Array(W * H)
  if (end < 0) return out
  const { data } = distanceTo({ width: W, height: H, data: hole })
  for (let i = 0; i < W * Math.min(H, Math.round(top + UPPER * (end - top))); i++) if (triangle[i] >= 0 && data[i] < REACH) out[i] = 1
  return out
}
