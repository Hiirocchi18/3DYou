/** The hair catalogue. Strands are loaded or grown when a style is worn. */
export interface HairStyleInfo {
  id: string
  label: string
  kind: 'hair' | 'beard' | 'brows'
  /** For filters in the interface. */
  length: 'none' | 'short' | 'medium' | 'long'
  texture: 'straight' | 'wavy' | 'curly' | 'coily' | 'braided' | 'locs'
  /** Paths below the site's root. A style without a pack grows from a recipe. */
  pack: string | null
  thumbnail: string | null
  /** The style's own colour. */
  color: string
  credit: string
}

type Row = [id: string, label: string, length: HairStyleInfo['length'], texture: HairStyleInfo['texture'], color: string, source?: keyof typeof CREDIT]

const CREDIT = {
  own: '3DYou (MIT)',
  humanoit: 'Humanoit hair library (MIT)',
  mesh: 'MakeHuman hair (CC0), turned into strands with Mesh2Hair (MIT)',
} as const

const HAIR: Row[] = [
  ['buzz', 'Buzz cut', 'short', 'straight', '#33271f'],
  ['short-crop', 'Short crop', 'short', 'straight', '#4d3827'],
  ['side-part', 'Side part', 'short', 'straight', '#30231a'],
  ['slick-back', 'Slicked back', 'short', 'straight', '#1d1816'],
  ['quiff', 'Quiff', 'short', 'wavy', '#7a603f'],
  ['pixie', 'Pixie', 'short', 'straight', '#81402a'],
  ['textured-crop', 'Layered crop', 'short', 'straight', '#30231a', 'mesh'],
  ['short-curls', 'Short curls', 'short', 'curly', '#4d3827'],
  ['coils', 'Short coils', 'short', 'coily', '#1d1816'],
  ['afro', 'Afro', 'medium', 'coily', '#1d1816'],
  ['curly', 'Shoulder curls', 'medium', 'curly', '#30231a'],
  ['bob', 'Bob', 'medium', 'straight', '#4d3827'],
  ['swept-bob', 'Swept bob', 'medium', 'straight', '#1d1816', 'mesh'],
  ['shag', 'Swept long bob', 'medium', 'straight', '#a98f69', 'mesh'],
  ['lob', 'Long bob', 'medium', 'wavy', '#7a603f'],
  ['french-bob', 'Bob with fringe', 'medium', 'straight', '#30231a', 'humanoit'],
  ['layers', 'Long layers', 'long', 'straight', '#7a603f', 'humanoit'],
  ['long-straight', 'Long and straight', 'long', 'straight', '#1d1816'],
  ['long-wavy', 'Long waves', 'long', 'wavy', '#a98f69'],
  ['sleek-long', 'Long and sleek', 'long', 'straight', '#30231a', 'mesh'],
  ['soft-waves', 'Soft waves', 'long', 'wavy', '#81402a', 'humanoit'],
  ['ringlets', 'Loose curls', 'long', 'curly', '#30231a', 'humanoit'],
  ['ponytail', 'Low ponytail', 'long', 'straight', '#4d3827', 'humanoit'],
  ['high-ponytail', 'High ponytail', 'long', 'straight', '#7a603f', 'mesh'],
  ['bun', 'Bun', 'medium', 'straight', '#1d1816', 'humanoit'],
  ['braid', 'Braid', 'long', 'braided', '#a98f69', 'humanoit'],
  ['box-braids', 'Box braids', 'long', 'braided', '#1d1816'],
  ['locs', 'Locs', 'long', 'locs', '#30231a'],
]

const BEARD: Row[] = [
  ['stubble', 'Stubble', 'short', 'straight', '#37291f'],
  ['short-beard', 'Short beard', 'short', 'straight', '#402f24'],
  ['full-beard', 'Full beard', 'medium', 'wavy', '#463326'],
  ['moustache', 'Moustache', 'short', 'straight', '#3c2d24'],
  ['goatee', 'Goatee', 'short', 'straight', '#31261f'],
]

const BROW: Row[] = [
  ['brows-natural', 'Natural', 'short', 'straight', '#352923'],
  ['brows-full', 'Full', 'short', 'straight', '#2f251f'],
  ['brows-fine', 'Fine', 'short', 'straight', '#3c2e26'],
  ['brows-arched', 'Arched', 'short', 'straight', '#322722'],
]

const list = (kind: HairStyleInfo['kind'], rows: Row[]): HairStyleInfo[] =>
  rows.map(([id, label, length, texture, color, source = 'own']) => ({
    id, label, kind, length, texture, color,
    pack: source === 'own' ? null : `assets/hair/${id}.pack`,
    thumbnail: `assets/hair/${id}.webp`,
    credit: CREDIT[source],
  }))

export const HAIR_STYLES: HairStyleInfo[] = [...list('hair', HAIR), ...list('beard', BEARD), ...list('brows', BROW)]

export const styleInfo = (id: string): HairStyleInfo | undefined => HAIR_STYLES.find((s) => s.id === id)
