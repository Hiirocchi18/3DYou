/** Loads or grows the styles of the catalogue on a body. */
import type { Strands } from '@/avatar/types'
import { loadPack } from '@/core/load'
import type { Vec3 } from '@/core/vec'
import { growBeard } from './beard'
import { growBrows } from './brows'
import { Face } from './face'
import type { BodyField } from './field'
import { growStubble, growStyle, type Bed } from './grow'
import { BEARDS, BROWS, RECIPES, STUBBLE } from './recipes'
import type { Scalp } from './scalp'
import { styleInfo } from './styles'
import { growTufts, readTufts, type TuftInfo } from './tufts'

export interface LoadedStyle {
  strands: Strands
  /** Base vertices at rest that the strands lie on. */
  from: Float32Array
}

/** Styles are made on the average body, whose distance field is `field`. The groom step then fits them to the body that wears them. */
export async function loadStyle(id: string, scalp: Scalp, field: BodyField): Promise<LoadedStyle> {
  const info = styleInfo(id)
  if (!info) throw new Error(`Hair style ${id} is missing`)
  const from = scalp.average
  if (info.pack) {
    const pack = await loadPack<TuftInfo & { origin: Vec3 }>(info.pack)
    const { guides, roots } = readTufts(pack)
    return { strands: growTufts(guides, roots, pack.data, field), from }
  }
  const strands = growRecipe(id, { scalp, rest: from, field })
  if (!strands) throw new Error(`Hair style ${id} has no recipe`)
  return { strands, from }
}

export function growRecipe(id: string, bed: Bed): Strands | null {
  const clipped = STUBBLE[id]
  if (clipped) return growStubble(bed, clipped.length, clipped.count, clipped.thick, clipped.color)
  const beard = BEARDS[id]
  if (beard) {
    const strands = growBeard(bed.scalp, new Face(bed.scalp), bed.rest, bed.field, beard, 5)
    if (strands) tone(strands, beard.color)
    return strands
  }
  const brows = BROWS[id]
  if (brows) return growBrows(bed, brows)
  return RECIPES[id] ? growStyle(bed, RECIPES[id]) : null
}

/** One colour with the variation between single hairs. */
function tone(strands: Strands, color: Vec3): void {
  const row = strands.points * 3
  for (let s = 0; s < strands.count; s++) {
    const own = 0.55 + 0.9 * (((s * 7919) % 997) / 997)
    for (let i = 0; i < row; i++) strands.colors[s * row + i] = Math.max(1, Math.round(255 * color[i % 3] * own))
  }
}
