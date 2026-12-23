/** Lengths and sizes the way people write them. Metres go in, metres come out. */
export type Units = 'metric' | 'imperial'

const INCH = 0.0254

/** Standing height: "172 cm" or "5 ft 8 in". */
export function heightText(metres: number, units: Units): string {
  if (units === 'metric') return `${Math.round(metres * 100)} cm`
  const { feet, inches } = feetAndInches(metres)
  return `${feet} ft ${inches} in`
}

/** Around the body or along a limb: "84 cm" or "33 in". */
export const lengthText = (metres: number, units: Units): string => (units === 'metric' ? `${Math.round(metres * 100)} cm` : `${(Math.round((metres / INCH) * 2) / 2).toFixed(1).replace('.0', '')} in`)

export function feetAndInches(metres: number): { feet: number; inches: number } {
  const total = Math.round(metres / INCH)
  return { feet: Math.floor(total / 12), inches: total % 12 }
}
export const fromFeet = (feet: number, inches: number): number => (feet * 12 + inches) * INCH

/** Reads "172", "1.72", "172 cm", "5'8", "5 ft 8 in" and "68 in". Null when it is none of them. */
export function readHeight(text: string, units: Units): number | null {
  const t = text.trim().toLowerCase().replace(',', '.')
  const number = String.raw`(\d+(?:\.\d+)?)`
  const both = t.match(new RegExp(`^${number}\\s*(?:'|’|′|ft|feet|foot)\\s*(?:${number}\\s*(?:"|”|″|''|in|inch|inches)?)?$`))
  if (both) return fromFeet(Number(both[1]), Number(both[2] ?? 0))
  const one = t.match(new RegExp(`^${number}\\s*(cm|m|in|inch|inches|"|”|″)?$`))
  if (!one) return null
  const value = Number(one[1])
  if (one[2] === 'cm') return value / 100
  if (one[2] === 'm') return value
  if (one[2]) return value * INCH
  // without a unit, sizes nobody can have in one unit belong to the other
  if (value < 3) return value
  if (units === 'metric') return value / 100
  return value < 9 ? value * 12 * INCH : value > 96 ? value / 100 : value * INCH
}

export function bytesText(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} kB`
  return `${bytes < 1e7 ? (bytes / 1e6).toFixed(1) : Math.round(bytes / 1e6)} MB`
}

export function timeText(seconds: number): string {
  const s = Math.max(0, seconds)
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s * 10) % 10)}`
}

export function savedText(at: number, now: number = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const date = new Date(at)
  return new Date(now).toDateString() === date.toDateString() ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
}
