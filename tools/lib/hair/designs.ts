/** The styles of the catalogue that are built ahead of time, with the look of their strands. */
import { BLACK, BLOND, BROWN, COPPER, DARK, LIGHT } from '@/hair/recipes'
import type { TuftInfo } from '@/hair/tufts'
import type { DesignSpec } from './humanoit'

export interface Design {
  /** Either a specification for Humanoit's designer or the name of a MakeHuman mesh. */
  source: DesignSpec | string
  guides: number
  tuft: TuftInfo
}

const tuft: TuftInfo = { each: 17, root: 0.0042, tip: 0.005, ragged: 0.25, frizz: 0.0008, thick: 0.00006, color: BROWN }
const design = (source: Design['source'], own: Partial<TuftInfo>, guides = 2300): Design => ({ source, guides, tuft: { ...tuft, ...own } })

export const DESIGNS: Record<string, Design> = {
  'french-bob': design({ family: 'bob', fringe: 'blunt', turnIn: 10 }, { color: DARK }),
  layers: design({ family: 'layers', fringe: 'curtain' }, { color: LIGHT, ragged: 0.4 }),
  'soft-waves': design({ family: 'waves', fringe: 'curtain', part: 12 }, { color: COPPER, tip: 0.006 }),
  ringlets: design({ family: 'curls' }, { color: DARK, tip: 0.0045, frizz: 0.0014 }),
  ponytail: design({ family: 'ponytail', fringe: 'wispy' }, { color: BROWN }),
  bun: design({ family: 'bun' }, { color: BLACK }),
  braid: design({ family: 'braid' }, { color: BLOND, tip: 0.0035 }),
  'textured-crop': design('short02', { color: DARK, tip: 0.003, ragged: 0.45 }),
  'swept-bob': design('bob01', { color: BLACK }),
  shag: design('bob02', { color: BLOND }),
  'high-ponytail': design('ponytail01', { color: LIGHT }),
  'sleek-long': design('long01', { color: DARK }),
}
