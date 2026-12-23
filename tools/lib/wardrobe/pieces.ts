/** Which pieces of the CC0 outfits of MakeHuman become garments of the wardrobe, and how their pictures are used. */

/** One connected patch of the texture layout, described where it lies on the texture and on the original body (decimetres). */
export interface Island {
  faces: number
  u: [number, number]
  v: [number, number]
  x: [number, number]
  y: [number, number]
}

/**
 * dye: folds and wear become a grey picture that any colour can be laid under
 * photo: colours stay as painted
 * relief: the painted colours are dropped, because they carry a logo or stripes. Only folds and shadows remain
 */
export type Paint = 'dye' | 'photo' | 'relief'

export interface Piece {
  id: string
  source: string
  /** Part an island belongs to, or null to leave it out. */
  part: (island: Island) => string | null
  paint: Record<string, Paint>
  /** Worn below another garment in the original, whose shadow has to go. */
  bared?: boolean
  /** Longest side of the pictures. */
  size?: number
}

const all = (name: string) => () => name
const below = (y: number, name: string) => (i: Island) => (i.y[1] < y ? name : null)
const above = (y: number, name: string) => (i: Island) => (i.y[1] > y ? name : null)
const shoe = (i: Island) => (i.y[1] > -6.5 ? null : i.y[1] < -8 ? 'sole' : 'main')

export const PIECES: Piece[] = [
  { id: 'fitted-tee', source: 'female_casualsuit01', part: above(2.5, 'main'), paint: { main: 'relief' } },
  { id: 'classic-tee', source: 'male_casualsuit06', part: above(2.5, 'main'), paint: { main: 'relief' } },
  { id: 'crew-long-sleeve', source: 'male_casualsuit02', part: above(2.5, 'main'), paint: { main: 'relief' } },
  { id: 'button-shirt', source: 'male_casualsuit01', part: above(2.5, 'main'), paint: { main: 'dye' } },
  { id: 'fitted-blouse', source: 'female_elegantsuit01', part: above(2, 'main'), paint: { main: 'relief' } },
  { id: 'field-jacket', source: 'male_casualsuit05', bared: true, part: (i) => (i.y[1] < 1.95 && i.y[0] < -5 ? null : i.faces === 94 || i.faces === 80 ? null : i.faces === 40 ? null : 'main'), paint: { main: 'dye' } },
  { id: 'suit-jacket', source: 'male_elegantsuit01', part: (i) => (i.y[0] < 0 ? null : i.faces === 519 || i.faces === 143 || (i.faces < 65 && i.faces > 36) ? 'shirt' : i.faces < 36 ? 'buttons' : 'main'), paint: { main: 'dye', shirt: 'photo', buttons: 'relief' } },
  { id: 'tailored-trousers', source: 'male_elegantsuit01', bared: true, part: (i) => (i.y[0] < -5 ? 'main' : null), paint: { main: 'relief' }, size: 768 },
  { id: 'slim-jeans', source: 'male_casualsuit04', bared: true, part: below(2, 'main'), paint: { main: 'dye' } },
  { id: 'straight-jeans', source: 'male_casualsuit01', bared: true, part: below(2.2, 'main'), paint: { main: 'dye' } },
  { id: 'leggings', source: 'female_sportsuit01', bared: true, part: below(2, 'main'), paint: { main: 'relief' }, size: 512 },
  { id: 'pencil-skirt', source: 'female_elegantsuit01', bared: true, part: below(2, 'main'), paint: { main: 'relief' }, size: 512 },
  { id: 'dungarees', source: 'male_worksuit01', part: (i) => (i.faces === 1048 ? 'shirt' : i.faces === 292 ? 'buckles' : i.faces === 44 || i.faces === 1 ? null : 'main'), paint: { main: 'dye', shirt: 'relief', buckles: 'photo' } },
  { id: 'leather-shoes', source: 'shoes01', part: shoe, paint: { main: 'dye', sole: 'dye' } },
  { id: 'dress-shoes', source: 'shoes03', part: (i) => (i.y[1] > -6.5 ? null : i.faces === 40 ? 'laces' : i.y[1] <= -7.95 ? 'sole' : 'main'), paint: { main: 'dye', sole: 'dye', laces: 'dye' }, size: 768 },
  { id: 'fedora', source: 'fedora_cocked', part: all('main'), paint: { main: 'dye' } },
]
