/** What the grown styles of the catalogue are made of. Lengths in metres, colours linear RGB. */
import type { Vec3 } from '@/core/vec'
import type { BeardShape } from './beard'
import type { BrowShape } from './brows'
import type { Recipe } from './grow'

export const BLACK: [Vec3, Vec3] = [[0.012, 0.009, 0.008], [0.02, 0.014, 0.011]]
export const DARK: [Vec3, Vec3] = [[0.026, 0.016, 0.01], [0.05, 0.028, 0.016]]
export const BROWN: [Vec3, Vec3] = [[0.06, 0.034, 0.019], [0.125, 0.068, 0.036]]
export const LIGHT: [Vec3, Vec3] = [[0.13, 0.08, 0.045], [0.26, 0.165, 0.09]]
export const BLOND: [Vec3, Vec3] = [[0.25, 0.165, 0.09], [0.52, 0.375, 0.215]]
export const COPPER: [Vec3, Vec3] = [[0.16, 0.052, 0.018], [0.3, 0.1, 0.034]]

const plain = { stand: 0, ragged: 0.25, frizz: 0.0008, guides: 1700, each: 21, thick: 0.00006 } as const

export const RECIPES: Record<string, Recipe> = {
  'short-crop': { ...plain, crown: 0.045, front: 0.05, side: 0.024, back: 0.026, nape: 0.012, part: null, sweep: 0.85, lean: 0.25, body: 0.011, stand: 0.3, tuft: [0.0032, 0.002], ragged: 0.5, guides: 4300, each: 9, fade: 0.35, color: BROWN },
  'side-part': { ...plain, crown: 0.085, front: 0.11, side: 0.03, back: 0.032, nape: 0.014, part: 0.42, sweep: -0.9, lean: -0.55, body: 0.015, stand: 0.12, tuft: [0.0032, 0.0028], guides: 4100, each: 9, fade: 0.3, color: DARK },
  'slick-back': { ...plain, crown: 0.12, front: 0.15, side: 0.042, back: 0.05, nape: 0.022, part: null, sweep: -3.2, fade: 0, body: 0.01, stand: 0.03, tuft: [0.0042, 0.004], guides: 2100, each: 18, frizz: 0.0004, color: BLACK },
  quiff: { ...plain, crown: 0.055, front: 0.08, side: 0.014, back: 0.02, nape: 0.01, part: null, sweep: -1.5, lean: 0.1, body: 0.026, stand: 0.26, tuft: [0.0032, 0.0024], guides: 4300, each: 9, fade: 0.55, color: LIGHT },
  pixie: { ...plain, crown: 0.075, front: 0.1, side: 0.05, back: 0.045, nape: 0.025, part: 0.3, sweep: 0.55, lean: -0.5, body: 0.013, stand: 0.08, tuft: [0.0032, 0.0026], ragged: 0.6, guides: 4000, each: 9, color: COPPER },
  bob: { ...plain, crown: 0.3, front: 0.3, side: 0.26, back: 0.24, nape: 0.12, cut: [0.0, 0.012], part: 0.12, sweep: -0.15, body: 0.013, tuft: [0.0042, 0.0055], ragged: 0.12, frizz: 0.0005, color: BROWN },
  lob: { ...plain, crown: 0.38, front: 0.38, side: 0.34, back: 0.33, nape: 0.2, cut: [-0.075, -0.06], part: -0.3, sweep: -0.2, body: 0.016, tuft: [0.0042, 0.007], curl: { radius: 0.006, pitch: 0.13, lock: 0.02, from: 0.35 }, color: LIGHT },
  'long-straight': { ...plain, crown: 0.62, front: 0.6, side: 0.56, back: 0.56, nape: 0.42, cut: [-0.24, -0.26], part: 0, sweep: -0.15, body: 0.013, tuft: [0.0042, 0.008], ragged: 0.2, frizz: 0.0006, color: BLACK },
  'long-wavy': { ...plain, crown: 0.58, front: 0.55, side: 0.52, back: 0.52, nape: 0.4, cut: [-0.2, -0.23], part: 0.25, sweep: -0.35, body: 0.022, tuft: [0.0042, 0.006], ragged: 0.45, frizz: 0.0014, curl: { radius: 0.0125, pitch: 0.115, lock: 0.024, from: 0.12, gather: 0.72 }, color: BLOND },
  curly: { ...plain, crown: 0.27, front: 0.2, side: 0.24, back: 0.27, nape: 0.2, part: -0.2, sweep: -0.1, body: 0.032, stand: 0.16, tuft: [0.004, 0.0055], ragged: 0.5, frizz: 0.0024, guides: 2300, each: 17, curl: { radius: 0.0105, pitch: 0.055, lock: 0.017, gather: 0.7 }, color: DARK },
  'short-curls': { ...plain, crown: 0.095, front: 0.09, side: 0.045, back: 0.05, nape: 0.025, part: null, sweep: 0.5, body: 0.026, stand: 0.4, tuft: [0.004, 0.0032], ragged: 0.4, frizz: 0.0012, guides: 2900, each: 13, fade: 0.35, curl: { radius: 0.0065, pitch: 0.026, lock: 0.0115 }, color: BROWN },
  coils: { ...plain, crown: 0.036, front: 0.028, side: 0.022, back: 0.028, nape: 0.014, part: null, sweep: 0, body: 0.02, stand: 0.9, tuft: [0.0042, 0.0022], ragged: 0.4, frizz: 0.0012, guides: 3600, each: 11, fade: 0.45, curl: { radius: 0.0032, pitch: 0.0105, lock: 0.006 }, color: BLACK },
  afro: { ...plain, crown: 0.078, front: 0.06, side: 0.062, back: 0.076, nape: 0.04, part: null, sweep: 0, body: 0.066, stand: 1, tuft: [0.003, 0.0055], ragged: 0.5, frizz: 0.0035, guides: 3400, each: 12, curl: { radius: 0.0055, pitch: 0.02, lock: 0.008 }, color: BLACK },
  'box-braids': { ...plain, crown: 0.52, front: 0.5, side: 0.47, back: 0.46, nape: 0.38, cut: [-0.2, -0.22], part: -0.1, sweep: -0.3, body: 0.012, tuft: [0, 0], guides: 250, each: 1, thick: 0.0001, rope: { kind: 'braid', radius: 0.0046, pitch: 0.021, strands: 9, fuzz: 0.25 }, color: BLACK },
  locs: { ...plain, crown: 0.36, front: 0.34, side: 0.32, back: 0.32, nape: 0.26, cut: [-0.1, -0.12], part: 0.1, sweep: -0.4, body: 0.016, tuft: [0, 0], guides: 190, each: 1, thick: 0.000105, rope: { kind: 'loc', radius: 0.0052, pitch: 0.026, strands: 17, fuzz: 0.6 }, color: DARK },
}

/** Clipped heads: length, number and radius of the hairs. */
export const STUBBLE: Record<string, { length: number; count: number; thick: number; color: Vec3 }> = {
  buzz: { length: 0.0055, count: 52000, thick: 0.000065, color: [0.03, 0.02, 0.013] },
}

export const BEARDS: Record<string, BeardShape & { color: Vec3 }> = {
  stubble: { parts: { moustache: 0.8, chin: 0.85, cheeks: 0.7, neck: 0.5 }, lengths: { moustache: 0.0022, chin: 0.0024, cheeks: 0.0019, neck: 0.0018 }, count: 9000, curl: 0.1, radius: 0.00006, color: [0.035, 0.022, 0.014] },
  'short-beard': { parts: { moustache: 1, chin: 1, cheeks: 0.95, neck: 0.8 }, lengths: { moustache: 0.007, chin: 0.01, cheeks: 0.0065, neck: 0.005 }, count: 16000, curl: 0.3, radius: 0.00007, color: [0.05, 0.029, 0.017] },
  'full-beard': { parts: { moustache: 1, chin: 1, cheeks: 1, neck: 1 }, lengths: { moustache: 0.014, chin: 0.045, cheeks: 0.022, neck: 0.02 }, count: 20000, curl: 0.75, radius: 0.00007, color: [0.06, 0.034, 0.019] },
  moustache: { parts: { moustache: 1, chin: 0, cheeks: 0, neck: 0 }, lengths: { moustache: 0.0125, chin: 0.004, cheeks: 0.004, neck: 0.004 }, count: 4500, curl: 0.15, radius: 0.00007, color: [0.045, 0.027, 0.017] },
  goatee: { parts: { moustache: 1, chin: 1, cheeks: 0, neck: 0.12 }, lengths: { moustache: 0.0085, chin: 0.017, cheeks: 0.005, neck: 0.005 }, count: 8500, curl: 0.35, radius: 0.00007, color: [0.03, 0.019, 0.013] },
}

export const BROWS: Record<string, BrowShape> = {
  'brows-natural': { width: 1, length: 0.0075, count: 1100, thick: 0.00005, arch: 0, brushed: 0.1, color: [0.035, 0.022, 0.015] },
  'brows-full': { width: 1.45, length: 0.009, count: 1900, thick: 0.000055, arch: 0, brushed: 0.45, color: [0.028, 0.018, 0.012] },
  'brows-fine': { width: 0.62, length: 0.006, count: 620, thick: 0.000045, arch: 0.001, brushed: 0, color: [0.045, 0.028, 0.018] },
  'brows-arched': { width: 0.9, length: 0.0072, count: 1050, thick: 0.00005, arch: 0.0028, brushed: 0.1, color: [0.032, 0.02, 0.014] },
}
