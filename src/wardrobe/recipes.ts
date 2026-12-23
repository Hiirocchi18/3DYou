/** How each garment of the wardrobe is made. The catalogue in catalogue.ts describes the same items to people. */
import type { GarmentSlot } from '@/avatar/types'
import type { Hex } from '@/avatar/spec'
import type { DesignId } from './humanoit'
import type { Hang } from './tailor'

/** Values from -1 to 1: `ease` and the adjustments the garment offers. Missing means 0. */
export type Knobs = Record<string, number>
export type Fit = Record<string, Record<string, number>>

export interface PartRecipe {
  /** Colour slot. Several parts can share one, such as the body of a hoodie and its ribbing. */
  slot: string
  regions: string[]
  fabric: string
  /** Follows the fabric the person chooses. */
  main?: boolean
  /** Colour relative to the slot: below 0 darker, above 0 lighter. */
  tone?: number
}

export interface SlotRecipe {
  id: string
  label: string
  color: Hex
  palette: Hex[]
}

/** Cloth cut by a builder of Humanoit. */
export interface CutSource {
  kind: 'cut'
  design: DesignId
  fit?: (k: Knobs) => Fit
  hang?: Hang
  /** Regions that lie on the shoulders. The others follow the cloth below them. Empty for garments without sleeves. */
  shell?: string[]
  /** Raises the middle of a front neckline that comes to a point, in metres. */
  neck?: number
  /** Regions sewn on top of the others. */
  over?: string[]
  /** Cuts a boot down to a shoe this far above the ankle joint, in metres. */
  low?: number
  /** Region with rips to close. */
  mend?: string
  /** Regions that rest on the shoulders more than on the neck, such as hoods. */
  collar?: string[]
}

/** Clothes made on the base mesh, stored as packs. */
export interface FittedSource {
  kind: 'fitted'
  piece: string
  hang?: Hang
  /** How far full ease moves the cloth, in metres. */
  ease?: number
  /** Distance added at normal ease, in metres. */
  loose?: number
  /** Least distance to what lies below, in metres. */
  room?: number
  /** Regions worn over the rest of the same piece, lifted a little further. */
  over?: string[]
  /** Rounds of smoothing of the skinning. More lets both legs carry the cloth between them. */
  smooth?: number
  /** Replace the turned-in edges of the mesh. */
  refold?: boolean
  /** Range of the length adjustment below the hips, as factors. */
  length?: [number, number]
  /** Cloth added at the lower hem at the shortest, middle and longest setting, in metres. */
  drop?: [number, number, number]
  /** Modelled inside trousers: the lower end has to widen when it is worn over them. */
  pinched?: boolean
  /** Straightens the lower edge of both legs, where taking out the old hem left it uneven. */
  level?: boolean
  /** Cuts trousers off at a share of the leg from hip to ankle, at the shortest, middle and longest setting. */
  crop?: [number, number, number]
}

/** Clothes drawn on the body by this project. */
export interface DraftSource {
  kind: 'draft'
  draft: string
  /** Values of the adjustments at which this piece starts. */
  preset?: Knobs
  hang?: Hang
}

export interface Recipe {
  id: string
  slot: GarmentSlot
  layer: number
  source: CutSource | FittedSource | DraftSource
  parts: PartRecipe[]
  slots: SlotRecipe[]
  /** Worn with an ordinary top, the top goes inside. */
  tucks?: boolean
  /** The top can go inside trousers. Above 0 it does so unless asked otherwise. */
  tuck?: number
  covers?: { top?: boolean; bottom?: boolean }
  /** Brings its own shirt: other tops are not shown below it. */
  whole?: boolean
  /** Shown from both sides: open jackets, skirts, wide sleeves. Default true, all cloth has an inside. */
  twoSided?: boolean
}

const NEUTRALS: Hex[] = ['#f2efe9', '#1d1e21', '#8b8f96', '#2b3a55', '#6b4a34', '#4d5a3f']
const BRIGHTS: Hex[] = ['#f2efe9', '#1d1e21', '#b3322b', '#2f5d8a', '#e0b13c', '#3f6b52', '#c98a93', '#7f7aa8']
const DENIMS: Hex[] = ['#3d5a80', '#22314a', '#7f9fc0', '#1f2023', '#c9c4b6', '#5b6b4e']
const LEATHERS: Hex[] = ['#1b1a1a', '#4a2f22', '#7a5230', '#5c1f22', '#2c3a30', '#b9a588']
const slot = (id: string, label: string, color: Hex, palette: Hex[]): SlotRecipe => ({ id, label, color, palette })
const span = (k: Knobs, name: string, low: number, high: number, middle = 0) => {
  const x = Math.max(-1, Math.min(1, k[name] ?? 0))
  return x < 0 ? middle + (middle - low) * x : middle + (high - middle) * x
}

export const RECIPES: Recipe[] = [
  {
    id: 'relaxed-tee', slot: 'top', tuck: -1, layer: 20, covers: { top: true },
    source: { kind: 'cut', design: 'tourTee', over: ['collar', 'trim'], neck: 0.004, shell: ['front', 'back', 'sleeves'], fit: (k) => ({ whole: { ease: span(k, 'ease', -14, 46, 4), length: span(k, 'length', 104, 176, 138) }, sleeves: { length: span(k, 'sleeves', 72, 150, 104) } }) },
    parts: [
      { slot: 'main', regions: ['front', 'back', 'sleeves', 'trim'], fabric: 'jersey', main: true },
      { slot: 'trim', regions: ['collar'], fabric: 'rib' },
    ],
    slots: [slot('main', 'Shirt', '#f2efe9', BRIGHTS), slot('trim', 'Collar', '#f2efe9', BRIGHTS)],
  },
  {
    id: 'knit-sweater', slot: 'top', tuck: -1, layer: 25, covers: { top: true },
    source: { kind: 'cut', design: 'knitCrew', over: ['neck', 'welt', 'cuffs'], neck: 0.013, shell: ['body', 'sleeves', 'neck'], fit: (k) => ({ whole: { ease: span(k, 'ease', -10, 40, 0), height: 0 }, sleeves: { length: span(k, 'sleeves', 86, 108, 99), ease: span(k, 'ease', -8, 30, 0) } }) },
    parts: [
      { slot: 'main', regions: ['body', 'sleeves'], fabric: 'knit', main: true },
      { slot: 'trim', regions: ['neck', 'welt', 'cuffs'], fabric: 'rib' },
    ],
    slots: [slot('main', 'Knit', '#c9b79c', NEUTRALS), slot('trim', 'Ribbing', '#c9b79c', NEUTRALS)],
  },
  {
    id: 'sweatshirt', slot: 'top', tuck: -1, layer: 25, covers: { top: true },
    source: { kind: 'cut', design: 'knitCrew', over: ['neck', 'welt', 'cuffs'], neck: 0.013, shell: ['body', 'sleeves', 'neck'], fit: (k) => ({ whole: { ease: span(k, 'ease', -14, 30, -6), height: 0 }, sleeves: { length: span(k, 'sleeves', 86, 106, 98), ease: span(k, 'ease', -10, 24, -4) } }) },
    parts: [
      { slot: 'main', regions: ['body', 'sleeves'], fabric: 'fleece', main: true },
      { slot: 'trim', regions: ['neck', 'welt', 'cuffs'], fabric: 'rib' },
    ],
    slots: [slot('main', 'Sweatshirt', '#8b8f96', BRIGHTS), slot('trim', 'Ribbing', '#8b8f96', BRIGHTS)],
  },
  {
    id: 'hoodie', slot: 'top', tuck: -1, layer: 28, covers: { top: true },
    source: { kind: 'cut', design: 'hoodie', over: ['ribbing', 'pocket', 'stitching', 'hardware', 'cord'], shell: ['body', 'sleeves'], collar: ['hood', 'cord', 'hardware'], fit: (k) => ({ whole: { ease: span(k, 'ease', -14, 40, 0), length: span(k, 'length', 96, 134, 112) }, sleeves: { length: span(k, 'sleeves', 88, 106, 99), ease: span(k, 'ease', -10, 26, 0) } }) },
    parts: [
      { slot: 'main', regions: ['body', 'sleeves', 'hood', 'pocket'], fabric: 'fleece', main: true },
      { slot: 'main', regions: ['ribbing'], fabric: 'rib' },
      { slot: 'main', regions: ['stitching'], fabric: 'fleece', tone: -0.08 },
      { slot: 'cord', regions: ['cord'], fabric: 'thread' },
      { slot: 'metal', regions: ['hardware'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Hoodie', '#4d5a3f', BRIGHTS), slot('cord', 'Cord', '#e9e4d8', NEUTRALS), slot('metal', 'Eyelets', '#b8b6b0', ['#b8b6b0', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'moto-jacket', slot: 'outer', layer: 45,
    source: { kind: 'cut', design: 'motoJacket', over: ['thread', 'hardware', 'welts', 'belt'], shell: ['body', 'sleeves', 'welts', 'thread'], collar: ['lapels'], fit: (k) => ({ whole: { ease: span(k, 'ease', -10, 34, 4), length: span(k, 'length', 88, 116, 100) }, sleeves: { length: span(k, 'sleeves', 90, 106, 99), ease: span(k, 'ease', -8, 26, 2) } }) },
    parts: [
      { slot: 'main', regions: ['body', 'sleeves', 'lapels', 'belt'], fabric: 'leather', main: true },
      { slot: 'main', regions: ['welts'], fabric: 'leather', tone: -0.05 },
      { slot: 'thread', regions: ['thread'], fabric: 'thread' },
      { slot: 'metal', regions: ['hardware'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Leather', '#1b1a1a', LEATHERS), slot('thread', 'Stitching', '#3a3734', ['#3a3734', '#b9a588', '#7d2f2c']), slot('metal', 'Zips', '#b8b6b0', ['#b8b6b0', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'cargo-trousers', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'cut', design: 'cargo', over: ['waistband', 'stitches', 'pockets', 'hardware', 'straps'], fit: (k) => ({ whole: { ease: span(k, 'ease', -8, 36, 4), length: span(k, 'length', 62, 108, 97) } }) },
    parts: [
      { slot: 'main', regions: ['whole', 'waistband', 'pockets', 'straps'], fabric: 'twill', main: true },
      { slot: 'main', regions: ['seams'], fabric: 'twill', tone: 0.06 },
      { slot: 'thread', regions: ['stitches'], fabric: 'thread' },
      { slot: 'metal', regions: ['hardware'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Trousers', '#5b6b4e', NEUTRALS), slot('thread', 'Stitching', '#8e9a7d', ['#8e9a7d', '#c9b79c', '#1d1e21']), slot('metal', 'Buttons', '#8f8b82', ['#8f8b82', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'denim-shorts', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'cut', design: 'cutoff', over: ['waistband', 'stitch', 'snaps', 'pockets'], mend: 'legs', fit: (k) => ({ whole: { ease: span(k, 'ease', -5, 40, 6), length: span(k, 'length', 100, 190, 140) } }) },
    parts: [
      { slot: 'main', regions: ['legs', 'waistband', 'pockets', 'seams'], fabric: 'denim', main: true },
      { slot: 'thread', regions: ['stitch'], fabric: 'thread' },
      { slot: 'metal', regions: ['snaps'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Denim', '#7f9fc0', DENIMS), slot('thread', 'Stitching', '#b98243', ['#b98243', '#e9e4d8', '#22314a']), slot('metal', 'Button', '#b9925a', ['#b9925a', '#b8b6b0', '#2a2a2c'])],
  },
  {
    id: 'pleated-skirt', slot: 'bottom', layer: 18,
    source: { kind: 'cut', design: 'plaidMini', over: ['waistband'], hang: 'skirt', fit: (k) => ({ whole: { ease: span(k, 'ease', -6, 30, 0), length: span(k, 'length', 100, 190, 125) }, pleats: { roundness: 55 }, waistband: { height: 50 } }) },
    parts: [{ slot: 'main', regions: ['pleats', 'waistband'], fabric: 'wool', main: true }],
    slots: [slot('main', 'Skirt', '#2b3a55', BRIGHTS)],
  },
  {
    id: 'sundress', slot: 'dress', layer: 18, covers: { top: true },
    source: { kind: 'cut', design: 'slipDress', hang: 'skirt', shell: [], fit: (k) => ({ whole: { ease: span(k, 'ease', -5, 30, 2), length: span(k, 'length', 110, 230, 170) } }) },
    parts: [{ slot: 'main', regions: ['bodice', 'skirt', 'trim', 'straps', 'lace'], fabric: 'linen', main: true }],
    slots: [slot('main', 'Dress', '#5c1f22', BRIGHTS)],
  },
  {
    id: 'flared-dress', slot: 'dress', layer: 18, covers: { top: true },
    source: { kind: 'cut', design: 'plaidDress', over: ['trim', 'waist', 'tie'], hang: 'skirt', shell: [], fit: (k) => ({ whole: { ease: span(k, 'ease', -5, 40, 4), length: span(k, 'length', 73, 155, 105) } }) },
    parts: [{ slot: 'main', regions: ['midriff', 'bodice', 'trim', 'waist', 'skirt', 'lining', 'tie'], fabric: 'poplin', main: true }],
    slots: [slot('main', 'Dress', '#3f6b52', BRIGHTS)],
  },
  {
    id: 'high-tops', slot: 'shoes', layer: 10,
    source: { kind: 'cut', design: 'highTops', hang: 'shoe' },
    parts: [
      { slot: 'main', regions: ['canvas', 'tongue', 'piping'], fabric: 'canvas', main: true },
      { slot: 'sole', regions: ['sole', 'cap', 'bumper'], fabric: 'rubber' },
      { slot: 'stripe', regions: ['stripe'], fabric: 'rubber' },
      { slot: 'laces', regions: ['laces', 'stitches'], fabric: 'thread' },
      { slot: 'metal', regions: ['eyelets'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Canvas', '#1d1e21', BRIGHTS), slot('sole', 'Sole', '#ece8dd', NEUTRALS), slot('stripe', 'Stripe', '#b3322b', BRIGHTS), slot('laces', 'Laces', '#f2efe9', BRIGHTS), slot('metal', 'Eyelets', '#d5d3cd', ['#d5d3cd', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'low-tops', slot: 'shoes', layer: 10,
    source: { kind: 'cut', design: 'highTops', hang: 'shoe', low: -0.006 },
    parts: [
      { slot: 'main', regions: ['canvas', 'tongue', 'piping'], fabric: 'canvas', main: true },
      { slot: 'sole', regions: ['sole', 'cap', 'bumper'], fabric: 'rubber' },
      { slot: 'stripe', regions: ['stripe'], fabric: 'rubber' },
      { slot: 'laces', regions: ['laces', 'stitches'], fabric: 'thread' },
      { slot: 'metal', regions: ['eyelets'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Canvas', '#22314a', BRIGHTS), slot('sole', 'Sole', '#f2efe9', NEUTRALS), slot('stripe', 'Stripe', '#b3322b', BRIGHTS), slot('laces', 'Laces', '#f2efe9', BRIGHTS), slot('metal', 'Eyelets', '#d5d3cd', ['#d5d3cd', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'leather-sneakers', slot: 'shoes', layer: 10,
    source: { kind: 'cut', design: 'highTops', hang: 'shoe', low: -0.006 },
    parts: [
      { slot: 'main', regions: ['canvas', 'tongue', 'piping'], fabric: 'leather', main: true },
      { slot: 'sole', regions: ['sole', 'cap', 'bumper'], fabric: 'rubber' },
      { slot: 'stripe', regions: ['stripe'], fabric: 'rubber' },
      { slot: 'laces', regions: ['laces', 'stitches'], fabric: 'thread' },
      { slot: 'metal', regions: ['eyelets'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Leather', '#f2efe9', ['#f2efe9', '#1b1a1a', '#b9a588', '#4a2f22', '#2b3a55', '#8b8f96']), slot('sole', 'Sole', '#f2efe9', NEUTRALS), slot('stripe', 'Stripe', '#f2efe9', BRIGHTS), slot('laces', 'Laces', '#f2efe9', BRIGHTS), slot('metal', 'Eyelets', '#d5d3cd', ['#d5d3cd', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'lace-up-boots', slot: 'shoes', layer: 10,
    source: { kind: 'cut', design: 'boots', hang: 'shoe' },
    parts: [
      { slot: 'main', regions: ['upper', 'facing'], fabric: 'leather', main: true },
      { slot: 'sole', regions: ['rubber'], fabric: 'rubber' },
      { slot: 'thread', regions: ['thread'], fabric: 'thread' },
      { slot: 'laces', regions: ['cords'], fabric: 'thread' },
      { slot: 'metal', regions: ['hardware'], fabric: 'metal' },
    ],
    slots: [slot('main', 'Leather', '#4a2f22', LEATHERS), slot('sole', 'Sole', '#23211f', NEUTRALS), slot('thread', 'Stitching', '#b9a588', ['#b9a588', '#3a3734', '#e0b13c']), slot('laces', 'Laces', '#23211f', NEUTRALS), slot('metal', 'Eyelets', '#a8a49a', ['#a8a49a', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'fitted-tee', slot: 'top', layer: 20, covers: { top: true }, tuck: -1,
    source: { kind: 'fitted', piece: 'fitted-tee', refold: true, drop: [-0.06, 0, 0.08] },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'jersey', main: true }],
    slots: [slot('main', 'Shirt', '#b3322b', BRIGHTS)],
  },
  {
    id: 'classic-tee', slot: 'top', layer: 20, covers: { top: true }, tuck: -1,
    source: { kind: 'fitted', piece: 'classic-tee', refold: true, drop: [-0.06, 0, 0.08] },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'jersey', main: true }],
    slots: [slot('main', 'Shirt', '#2f5d8a', BRIGHTS)],
  },
  {
    id: 'jersey-dress', slot: 'dress', layer: 20, covers: { top: true },
    source: { kind: 'fitted', piece: 'classic-tee', refold: true, hang: 'skirt', drop: [0.16, 0.27, 0.5], loose: 0.007 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'jersey', main: true }],
    slots: [slot('main', 'Dress', '#22314a', BRIGHTS)],
  },
  {
    id: 'crew-long-sleeve', slot: 'top', layer: 20, covers: { top: true }, tuck: -1,
    source: { kind: 'fitted', piece: 'crew-long-sleeve', refold: true, drop: [-0.06, 0, 0.08] },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'jersey', main: true }],
    slots: [slot('main', 'Shirt', '#4d5a3f', BRIGHTS)],
  },
  {
    id: 'button-shirt', slot: 'top', layer: 20, covers: { top: true }, tuck: 1,
    source: { kind: 'fitted', piece: 'button-shirt', drop: [0.03, 0.09, 0.15], pinched: true },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'poplin', main: true }],
    slots: [slot('main', 'Shirt', '#dfe6ee', ['#dfe6ee', '#f2efe9', '#3d5a80', '#1d1e21', '#c98a93', '#5b6b4e'])],
  },
  {
    id: 'check-shirt', slot: 'top', layer: 20, covers: { top: true }, tuck: -1,
    source: { kind: 'fitted', piece: 'button-shirt', drop: [0.03, 0.09, 0.15], pinched: true, loose: 0.006 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'flannel+tartan', main: true }],
    slots: [slot('main', 'Shirt', '#a5382f', ['#a5382f', '#3f6b52', '#2f5d8a', '#8b8f96', '#b7862f', '#6b4a34'])],
  },
  {
    id: 'fitted-blouse', slot: 'top', layer: 20, covers: { top: true }, tuck: -1,
    source: { kind: 'fitted', piece: 'fitted-blouse' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'poplin', main: true }],
    slots: [slot('main', 'Blouse', '#f2efe9', BRIGHTS)],
  },
  {
    id: 'field-jacket', slot: 'outer', layer: 45,
    source: { kind: 'fitted', piece: 'field-jacket', ease: 0.015, loose: 0.006 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'canvas', main: true }],
    slots: [slot('main', 'Jacket', '#5b6b4e', NEUTRALS)],
  },
  {
    id: 'suit-jacket', slot: 'top', layer: 30, covers: { top: true }, whole: true,
    source: { kind: 'fitted', piece: 'suit-jacket', over: ['main', 'buttons'], ease: 0.01, loose: 0.005 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'wool', main: true }, { slot: 'shirt', regions: ['shirt'], fabric: 'poplin' }, { slot: 'buttons', regions: ['buttons'], fabric: 'plastic' }],
    slots: [slot('main', 'Suit', '#2b2f3a', ['#2b2f3a', '#1d1e21', '#5a5d63', '#6b4a34', '#8a7f6d', '#3f4a3c']), slot('shirt', 'Shirt and tie', '#ffffff', ['#ffffff', '#dfe6ee', '#e8d9c8', '#c9d6c6']), slot('buttons', 'Buttons', '#23211f', NEUTRALS)],
  },
  {
    id: 'blazer', slot: 'outer', layer: 42,
    source: { kind: 'fitted', piece: 'suit-jacket', ease: 0.012, loose: 0.007 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'wool', main: true }, { slot: 'buttons', regions: ['buttons'], fabric: 'plastic' }],
    slots: [slot('main', 'Blazer', '#8a7f6d', ['#8a7f6d', '#2b2f3a', '#1d1e21', '#5a5d63', '#6b4a34', '#3f4a3c']), slot('buttons', 'Buttons', '#4a2f22', NEUTRALS)],
  },
  {
    id: 'tailored-trousers', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'fitted', piece: 'tailored-trousers', refold: true, level: true },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'wool', main: true }],
    slots: [slot('main', 'Trousers', '#2b2f3a', ['#2b2f3a', '#1d1e21', '#5a5d63', '#b7a284', '#6b4a34', '#3f4a3c'])],
  },
  {
    id: 'chinos', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'fitted', piece: 'tailored-trousers', refold: true, level: true, crop: [0.72, 1.5, 1.5] },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'twill', main: true }],
    slots: [slot('main', 'Chinos', '#b7a284', ['#b7a284', '#2b3a55', '#4d5a3f', '#1d1e21', '#7a5230', '#e2dccd'])],
  },
  {
    id: 'chino-shorts', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'fitted', piece: 'tailored-trousers', refold: true, crop: [0.3, 0.42, 0.56], loose: 0.006 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'twill', main: true }],
    slots: [slot('main', 'Shorts', '#2b3a55', ['#2b3a55', '#b7a284', '#4d5a3f', '#1d1e21', '#a5563f', '#e2dccd'])],
  },
  {
    id: 'slim-jeans', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'fitted', piece: 'slim-jeans', refold: true },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'denim', main: true }],
    slots: [slot('main', 'Denim', '#4f6f9a', DENIMS)],
  },
  {
    id: 'straight-jeans', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'fitted', piece: 'straight-jeans' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'denim', main: true }],
    slots: [slot('main', 'Denim', '#2f4668', DENIMS)],
  },
  {
    id: 'leggings', slot: 'bottom', layer: 16, covers: { bottom: true },
    source: { kind: 'fitted', piece: 'leggings', refold: true, ease: 0.003, loose: 0 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'nylon', main: true }],
    slots: [slot('main', 'Leggings', '#1d1e21', NEUTRALS)],
  },
  {
    id: 'pencil-skirt', slot: 'bottom', layer: 18,
    source: { kind: 'fitted', piece: 'pencil-skirt', refold: true, hang: 'skirt', length: [0.75, 1.6] },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'wool', main: true }],
    slots: [slot('main', 'Skirt', '#3a3d45', NEUTRALS)],
  },
  {
    id: 'dungarees', slot: 'dress', layer: 18, covers: { top: true, bottom: true },
    source: { kind: 'fitted', piece: 'dungarees', over: ['main', 'buckles'] },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'denim', main: true }, { slot: 'shirt', regions: ['shirt'], fabric: 'jersey' }, { slot: 'buckles', regions: ['buckles'], fabric: 'metal' }],
    slots: [slot('main', 'Dungarees', '#4f6f9a', DENIMS), slot('shirt', 'T-shirt', '#f2efe9', BRIGHTS), slot('buckles', 'Buckles', '#d5d3cd', ['#d5d3cd', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'leather-shoes', slot: 'shoes', layer: 10,
    source: { kind: 'fitted', piece: 'leather-shoes', hang: 'shoe', ease: 0 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'leather', main: true }, { slot: 'sole', regions: ['sole'], fabric: 'rubber' }],
    slots: [slot('main', 'Leather', '#8a4a26', LEATHERS), slot('sole', 'Sole', '#8a6238', NEUTRALS)],
  },
  {
    id: 'dress-shoes', slot: 'shoes', layer: 10,
    source: { kind: 'fitted', piece: 'dress-shoes', hang: 'shoe', ease: 0 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'leather', main: true }, { slot: 'laces', regions: ['laces'], fabric: 'thread' }, { slot: 'sole', regions: ['sole'], fabric: 'rubber' }],
    slots: [slot('main', 'Leather', '#1b1a1a', LEATHERS), slot('laces', 'Laces', '#1b1a1a', NEUTRALS), slot('sole', 'Sole', '#23211f', NEUTRALS)],
  },
  {
    id: 'glasses', slot: 'glasses', layer: 50,
    source: { kind: 'cut', design: 'glasses', hang: 'hat', fit: (k) => ({ whole: { scale: span(k, 'size', 90, 114, 98), height: 50 + 8 * (k.height ?? 0) } }) },
    parts: [{ slot: 'main', regions: ['whole', 'temples'], fabric: 'acetate', main: true }, { slot: 'lens', regions: ['lenses'], fabric: 'glass' }, { slot: 'metal', regions: ['hardware'], fabric: 'metal' }],
    slots: [slot('main', 'Frame', '#17120f', ['#17120f', '#5a2f1a', '#8a6238', '#22314a', '#4a4d52', '#d8cbb8']), slot('lens', 'Lenses', '#e8eef0', ['#e8eef0', '#e6d9b8', '#cfdcea']), slot('metal', 'Hinges', '#d5d3cd', ['#d5d3cd', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'sunglasses', slot: 'glasses', layer: 50,
    source: { kind: 'cut', design: 'glasses', hang: 'hat', fit: (k) => ({ whole: { scale: span(k, 'size', 90, 114, 104), height: 50 + 8 * (k.height ?? 0) } }) },
    parts: [{ slot: 'main', regions: ['whole', 'temples'], fabric: 'acetate', main: true }, { slot: 'lens', regions: ['lenses'], fabric: 'tinted' }, { slot: 'metal', regions: ['hardware'], fabric: 'metal' }],
    slots: [slot('main', 'Frame', '#17120f', ['#17120f', '#5a2f1a', '#8a6238', '#22314a', '#4a4d52', '#d8cbb8']), slot('lens', 'Lenses', '#1c1d1f', ['#1c1d1f', '#3a2a1c', '#26352c', '#2a3346']), slot('metal', 'Hinges', '#d5d3cd', ['#d5d3cd', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'fedora', slot: 'hat', layer: 50,
    source: { kind: 'fitted', piece: 'fedora', hang: 'hat', ease: 0.004, loose: 0.002 },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'wool', main: true }],
    slots: [slot('main', 'Hat', '#6d6660', NEUTRALS)],
  },
  {
    id: 'tank-top', slot: 'top', layer: 15, covers: { top: true }, tuck: -1,
    source: { kind: 'draft', draft: 'tank' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'rib', main: true }],
    slots: [slot('main', 'Tank top', '#f2efe9', BRIGHTS)],
  },
  {
    id: 'roll-neck', slot: 'top', layer: 20, covers: { top: true }, tuck: -1,
    source: { kind: 'draft', draft: 'rollneck' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'wool', main: true }, { slot: 'main', regions: ['band'], fabric: 'rib' }],
    slots: [slot('main', 'Roll-neck', '#1d1e21', NEUTRALS)],
  },
  {
    id: 'cardigan', slot: 'outer', layer: 40,
    source: { kind: 'draft', draft: 'cardigan' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'wool', main: true }, { slot: 'trim', regions: ['band'], fabric: 'rib' }],
    slots: [slot('main', 'Knit', '#8a7f6d', NEUTRALS), slot('trim', 'Ribbing', '#8a7f6d', NEUTRALS)],
  },
  {
    id: 'bomber', slot: 'outer', layer: 42,
    source: { kind: 'draft', draft: 'bomber' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'nylon', main: true }, { slot: 'trim', regions: ['band'], fabric: 'rib' }, { slot: 'zip', regions: ['zip'], fabric: 'metal' }],
    slots: [slot('main', 'Jacket', '#2c3a30', NEUTRALS), slot('trim', 'Ribbing', '#1d1e21', NEUTRALS), slot('zip', 'Zip', '#a8a49a', ['#a8a49a', '#c9a86a', '#2a2a2c'])],
  },
  {
    id: 'joggers', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'draft', draft: 'joggers' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'fleece', main: true }, { slot: 'trim', regions: ['band'], fabric: 'rib' }],
    slots: [slot('main', 'Joggers', '#8b8f96', NEUTRALS), slot('trim', 'Cuffs', '#8b8f96', NEUTRALS)],
  },
  {
    id: 'wide-trousers', slot: 'bottom', layer: 18, covers: { bottom: true },
    source: { kind: 'draft', draft: 'wide-trousers' },
    parts: [{ slot: 'main', regions: ['main', 'band'], fabric: 'linen', main: true }],
    slots: [slot('main', 'Trousers', '#cbbfa6', NEUTRALS)],
  },
  {
    id: 'flared-skirt', slot: 'bottom', layer: 18, tucks: true,
    source: { kind: 'draft', draft: 'skirt', hang: 'skirt' },
    parts: [{ slot: 'main', regions: ['main', 'band'], fabric: 'twill', main: true }],
    slots: [slot('main', 'Skirt', '#6b4a34', BRIGHTS)],
  },
  {
    id: 'midi-skirt', slot: 'bottom', layer: 18, tucks: true,
    source: { kind: 'draft', draft: 'skirt', hang: 'skirt', preset: { length: 0.25, flare: -0.62 } },
    parts: [{ slot: 'main', regions: ['main', 'band'], fabric: 'satin', main: true }],
    slots: [slot('main', 'Skirt', '#7d8a72', ['#7d8a72', '#c9b79c', '#1d1e21', '#5c1f22', '#2f5d8a', '#c98a93'])],
  },
  {
    id: 'crew-socks', slot: 'socks', layer: 5,
    source: { kind: 'draft', draft: 'socks', hang: 'shoe' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'jersey', main: true }, { slot: 'main', regions: ['band'], fabric: 'rib' }],
    slots: [slot('main', 'Socks', '#f2efe9', BRIGHTS)],
  },
  {
    id: 'beanie', slot: 'hat', layer: 50,
    source: { kind: 'draft', draft: 'beanie', hang: 'hat' },
    parts: [{ slot: 'main', regions: ['main', 'band'], fabric: 'rib', main: true }],
    slots: [slot('main', 'Beanie', '#b3322b', BRIGHTS)],
  },
  {
    id: 'cap', slot: 'hat', layer: 50,
    source: { kind: 'draft', draft: 'cap', hang: 'hat' },
    parts: [{ slot: 'main', regions: ['main'], fabric: 'twill', main: true }, { slot: 'peak', regions: ['peak', 'under'], fabric: 'twill' }],
    slots: [slot('main', 'Cap', '#2b3a55', BRIGHTS), slot('peak', 'Peak', '#2b3a55', BRIGHTS)],
  },
]

export const RECIPE: ReadonlyMap<string, Recipe> = new Map(RECIPES.map((r) => [r.id, r]))
