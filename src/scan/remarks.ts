/** What the person should know about their photo: parts that it does not show, or not well. */
import type { ScanNote } from '@/avatar/types'
import type { Quat } from '@/core/vec'
import { rotate } from '@/core/vec'
import type { Covers } from '@/photo/covers'
import type { Reading, View } from '@/photo/types'

/** Pixels from chin to forehead below which a likeness is a matter of luck, and of the whole person. */
const SMALL_FACE = 70
const SMALL_PERSON = 620

/** Share of one place in the head view that a class covers. */
function covered({ classes, crop, size }: View, x: number, y: number, radius: number): { skin: number; hair: number; things: number } {
  const k = size / (2 * crop.half)
  const [u, v, r] = [(x - crop.cx + crop.half) * k, (y - crop.cy + crop.half) * k, Math.max(1, radius * k)]
  const sum = { skin: 0, hair: 0, things: 0 }
  let count = 0
  for (let j = Math.floor(v - r); j <= v + r; j++)
    for (let i = Math.floor(u - r); i <= u + r; i++) {
      if (i < 0 || j < 0 || i >= size || j >= size || Math.hypot(i - u, j - v) > r) continue
      const at = j * size + i
      sum.skin += classes.faceSkin.data[at] + classes.bodySkin.data[at]
      sum.hair += classes.hair.data[at]
      sum.things += classes.clothes.data[at] + classes.other.data[at]
      count++
    }
  return { skin: sum.skin / (count || 1), hair: sum.hair / (count || 1), things: sum.things / (count || 1) }
}

export function remarksOn(reading: Reading, trunkTurn: Quat, closeUp: boolean, covers: Pick<Covers, 'mask' | 'dark'>): ScanNote[] {
  const { pose, face, height, width, head } = reading
  const notes: ScanNote[] = []
  const shown = (id: number) => pose[id].visibility > 0.4 && pose[id].y < height * 0.995 && pose[id].x > 0 && pose[id].x < width
  const legs = shown(25) || shown(26)
  if (!legs) notes.push('legs-hidden')
  else if (!shown(31) && !shown(32) && !shown(27) && !shown(28)) notes.push('feet-hidden')
  if (!reading.hands.l && !reading.hands.r && !shown(19) && !shown(20)) notes.push('hands-hidden')

  const forward = rotate(trunkTurn, [0, 0, 1])
  const away = Math.abs(Math.atan2(forward[0], forward[2]))
  if (away > 1.9) notes.push('back-view')
  else if (away > 0.9) notes.push('side-view')

  if (!face) {
    if (away <= 1.9 && !closeUp) notes.push('face-hidden')
  } else {
    const p = face.points
    const tall = Math.hypot(p[10 * 3] - p[152 * 3], p[10 * 3 + 1] - p[152 * 3 + 1])
    if (tall < SMALL_FACE && !closeUp) notes.push('face-small')
    // from chin to forehead, once more as far above it
    const above = covered(head, p[10 * 3] + (p[10 * 3] - p[152 * 3]) * 0.22, p[10 * 3 + 1] + (p[10 * 3 + 1] - p[152 * 3 + 1]) * 0.22, tall * 0.1)
    if (above.things > 0.6) notes.push('hat')
    if (covers.mask) notes.push('mask')
    if (covers.dark && !closeUp) notes.push('dark-glasses')
  }
  // the reader leaves null behind when it cannot find a face in the second photo
  if (reading.portrait !== undefined && !closeUp) notes.push('close-up-unused')
  const rows = reading.pose.filter((q) => q.visibility > 0.4).map((q) => q.y)
  if (Math.max(...rows) - Math.min(...rows) < SMALL_PERSON * (legs ? 1 : 0.5)) notes.push('low-resolution')
  return notes
}
