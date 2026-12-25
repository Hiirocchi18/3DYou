/**
 * Where the shaft of a boot stands in the photo. The leg inside was fitted as a whole and may be a centimetre or two beside the
 * leather, and then a zip on the outer side of the boot lies just out of sight, and ground on the inner side comes onto it. So the
 * outline of the shaft is laid on the one that the photo shows, row by row.
 */
import { clamp, lerp, smoothstep } from '@/core/linalg'

/** Heights at rest between which the leather begins to follow the outline of the shaft. */
const FROM = [0.09, 0.12] as const
/** An edge is looked for this far away at most, against the width of the shaft. Further away there is another leg. */
const REACH = 0.3

/** One height of a shaft in the photo: its row, its left and right end on the mesh, and how far the ends are from those in the photo. */
export interface TrimRow {
  y: number
  left: number
  right: number
  moves: [number, number]
}

const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]

/** `xy` holds the rings of the upper in pixels (x, y, inverse depth), `heights` their heights at rest, and `inside` tells whether a pixel shows the person. */
export function trimOf(xy: ArrayLike<number>, heights: ArrayLike<number>, columns: number, inside: (x: number, y: number) => boolean): TrimRow[] {
  const rows: { y: number; left: number; right: number; found: (number | null)[] }[] = []
  for (let first = 0; first + columns < heights.length; first += columns + 1) {
    let [y, height, left, right] = [0, 0, Infinity, -Infinity]
    for (let i = first; i <= first + columns; i++) {
      y += xy[i * 3 + 1] / (columns + 1)
      height += heights[i] / (columns + 1)
      left = Math.min(left, xy[i * 3])
      right = Math.max(right, xy[i * 3])
    }
    if (height < FROM[0]) continue
    const most = REACH * (right - left)
    const found = ([[left, -1], [right, 1]] as const).map(([x, out]) => {
      const way = inside(x, y) ? out : -out
      for (let d = 0; d <= most; d++) if (inside(x + way * d, y) !== (way === out)) return way * d
      return null
    })
    rows.push({ y, left, right, found })
  }
  // single rows may meet a strap, a hem or a stain
  const usual = [0, 1].map((k) => {
    const list = rows.flatMap(({ found }) => (found[k] === null ? [] : [found[k]!]))
    return list.length > 0.4 * rows.length ? middle(list) : null
  })
  return rows.map(({ y, left, right }, i) => {
    const near = [0, 1].map((k) => {
      if (usual[k] === null) return null
      const beside = rows.slice(Math.max(0, i - 3), i + 4).flatMap((r) => (r.found[k] === null ? [] : [r.found[k]!]))
      const free = 0.1 * (right - left)
      return beside.length ? clamp(middle(beside), usual[k]! - free, usual[k]! + free) : usual[k]
    })
    // where the other leg hides one side, the shaft is as wide as the mesh
    return { y, left, right, moves: [near[0] ?? near[1] ?? 0, near[1] ?? near[0] ?? 0] }
  })
}

/** How far a pixel of the mesh has to go sideways to find its leather in the photo. */
export function moveAt(rows: TrimRow[], x: number, y: number, height: number): number {
  const share = smoothstep(FROM[0], FROM[1], height)
  if (!share || !rows.length) return 0
  // rings go upwards, rows of pixels downwards
  let i = 0
  while (i < rows.length - 1 && rows[i + 1].y > y) i++
  const [a, b] = [rows[i], rows[Math.min(rows.length - 1, i + 1)]]
  const t = a === b || a.y === b.y ? 0 : clamp((a.y - y) / (a.y - b.y), 0, 1)
  const [left, right] = [lerp(a.left, b.left, t), lerp(a.right, b.right, t)]
  const at = clamp((x - left) / Math.max(1, right - left), 0, 1)
  return share * lerp(lerp(a.moves[0], b.moves[0], t), lerp(a.moves[1], b.moves[1], t), at)
}
