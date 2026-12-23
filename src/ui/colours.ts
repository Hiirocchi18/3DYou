/** Colours with names, so that a swatch never speaks to the eye alone. */
import type { NamedColour } from '@/ui/kit'

const NAMES: [string, string][] = [
  ['White', '#ffffff'], ['Off-white', '#f2efe9'], ['Ivory', '#ece8dd'], ['Silver', '#b8b6b0'], ['Light grey', '#d5d3cd'], ['Grey', '#8b8f96'], ['Charcoal', '#4a4d54'], ['Black', '#1b1a1a'],
  ['Cream', '#e8d9c8'], ['Beige', '#cbbfa6'], ['Sand', '#c9b79c'], ['Khaki', '#b7a284'], ['Tan', '#b98243'], ['Cognac', '#8a4a26'], ['Chestnut', '#6b4a34'], ['Dark brown', '#4a2f22'], ['Espresso', '#2e1d15'],
  ['Red', '#b3322b'], ['Bright red', '#e0392d'], ['Burgundy', '#5c1f22'], ['Rust', '#b5532a'], ['Orange', '#e07b2c'], ['Mustard', '#d29a3c'], ['Yellow', '#f0c83c'], ['Gold', '#c9a86a'],
  ['Pink', '#e3a3ad'], ['Rose', '#c98a93'], ['Magenta', '#b0306a'], ['Plum', '#5b2a4a'], ['Purple', '#6a4a9c'], ['Lilac', '#b9a3d4'],
  ['Navy', '#22314a'], ['Ink blue', '#2b2f3a'], ['Dark denim', '#2f4668'], ['Denim blue', '#4f6f9a'], ['Light denim', '#7f9fc0'], ['Blue', '#2f5d8a'], ['Sky blue', '#a9c8e4'], ['Pale blue', '#dfe6ee'], ['Teal', '#2a6f77'],
  ['Forest green', '#3f6b52'], ['Olive', '#4d5a3f'], ['Moss', '#5b6b4e'], ['Sage', '#8e9a7d'], ['Mint', '#c9d6c6'], ['Green', '#2f9e62'],
]

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
const known = NAMES.map(([name, hex]) => ({ name, rgb: rgb(hex) }))

/** The closest name, for colours that arrive without one. */
export function colourName(hex: string): string {
  const [r, g, b] = rgb(hex)
  let best = known[0]
  let least = Infinity
  for (const k of known) {
    // eyes notice green most and blue least
    const d = 2 * (r - k.rgb[0]) ** 2 + 4 * (g - k.rgb[1]) ** 2 + 3 * (b - k.rgb[2]) ** 2
    if (d < least) [best, least] = [k, d]
  }
  return best.name
}

/** Names a palette and keeps the names apart. */
export function named(palette: readonly string[]): NamedColour[] {
  const seen = new Map<string, number>()
  return [...new Set(palette)].map((hex) => {
    const name = colourName(hex)
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return { hex, name: n > 1 ? `${name} ${n}` : name }
  })
}

export const HAIR_COLOURS: NamedColour[] = [
  { name: 'Black', hex: '#17120f' }, { name: 'Soft black', hex: '#2a1f1a' }, { name: 'Dark brown', hex: '#3a271b' }, { name: 'Chestnut', hex: '#5c3a26' }, { name: 'Light brown', hex: '#7d5a3c' }, { name: 'Auburn', hex: '#6e2f1c' },
  { name: 'Copper', hex: '#a04e24' }, { name: 'Dark blond', hex: '#9a7b52' }, { name: 'Golden blond', hex: '#c6a066' }, { name: 'Light blond', hex: '#dcc495' }, { name: 'Silver', hex: '#b9b7b3' }, { name: 'White', hex: '#e9e6e0' },
  { name: 'Rose', hex: '#c77f8d' }, { name: 'Red', hex: '#a3252a' }, { name: 'Teal', hex: '#23707a' }, { name: 'Violet', hex: '#5d4691' },
]
export const EYE_COLOURS: NamedColour[] = [
  { name: 'Dark brown', hex: '#3b2314' }, { name: 'Brown', hex: '#5f3a1f' }, { name: 'Light brown', hex: '#85582e' }, { name: 'Amber', hex: '#a8742c' }, { name: 'Hazel', hex: '#7c6a37' }, { name: 'Green', hex: '#5f7a4d' },
  { name: 'Grey green', hex: '#73877b' }, { name: 'Grey', hex: '#8391a0' }, { name: 'Blue', hex: '#5a86b0' }, { name: 'Deep blue', hex: '#33598c' },
]
export const LIP_COLOURS: NamedColour[] = [
  { name: 'Nude rose', hex: '#b5736a' }, { name: 'Warm nude', hex: '#a8674f' }, { name: 'Rose', hex: '#b84f5f' }, { name: 'Coral', hex: '#d9604c' }, { name: 'Red', hex: '#b01c26' }, { name: 'Brick', hex: '#8e352a' }, { name: 'Berry', hex: '#7d2142' }, { name: 'Plum', hex: '#54203a' },
]
export const SHADOW_COLOURS: NamedColour[] = [
  { name: 'Taupe', hex: '#7a5a4a' }, { name: 'Bronze', hex: '#8f5f34' }, { name: 'Gold', hex: '#b98f48' }, { name: 'Rose', hex: '#a86670' }, { name: 'Plum', hex: '#5e3350' }, { name: 'Smoke', hex: '#3b3a40' }, { name: 'Blue', hex: '#3f5f8c' }, { name: 'Green', hex: '#4c6a52' },
]
export const LINER_COLOURS: NamedColour[] = [{ name: 'Black', hex: '#1a1412' }, { name: 'Brown', hex: '#4a2c1c' }, { name: 'Grey', hex: '#4c4f56' }, { name: 'Navy', hex: '#1f2c4d' }, { name: 'White', hex: '#e9e6e0' }]
