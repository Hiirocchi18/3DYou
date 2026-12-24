/** The people to choose from when a photo shows more than one. */
import type { PersonBox } from '@/photo/types'

export interface Somebody {
  box: PersonBox
  /** The place in the list of the reader. */
  index: number
}

/** How much of the two boxes together both of them cover. */
function shared(a: PersonBox, b: PersonBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return 0
  return (width * height) / (a.width * a.height + b.width * b.height - width * height)
}

/** Everybody once: a face close to the camera is sometimes found twice in the same place. */
export function everybodyOnce(people: PersonBox[]): Somebody[] {
  const kept: Somebody[] = []
  people.forEach((box, index) => {
    if (!kept.some((other) => shared(other.box, box) > 0.75)) kept.push({ box, index })
  })
  return kept
}
