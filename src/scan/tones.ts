/**
 * Skin tones to choose from before a photo is measured. A photo mixes the skin with its light: brown skin in the sun and pale
 * skin in the shade can have the same colour in it, and nothing else in the picture tells them apart for certain.
 */
export interface SkinTone {
  name: string
  /** Lightness in Lab: 100 is white paper beside it, in the same light. */
  lightness: number
  hex: string
}

export const SKIN_TONES: SkinTone[] = [
  { name: 'Very light', lightness: 75, hex: '#d5b29c' },
  { name: 'Light', lightness: 69, hex: '#c6a18b' },
  { name: 'Medium light', lightness: 63, hex: '#b7917a' },
  { name: 'Medium', lightness: 56, hex: '#a67e67' },
  { name: 'Medium deep', lightness: 49, hex: '#936c56' },
  { name: 'Deep', lightness: 42, hex: '#7f5b47' },
  { name: 'Very deep', lightness: 35, hex: '#6b4b39' },
  { name: 'Deepest', lightness: 29, hex: '#5a3e2f' },
]
