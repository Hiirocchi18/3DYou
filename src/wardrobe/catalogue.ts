/** The wardrobe as people see it: names, colours and what can be changed. */
import type { GarmentSlot } from '@/avatar/types'
import type { Hex } from '@/avatar/spec'
import { RECIPES, type Recipe } from './recipes'

export interface ColourInfo {
  id: string
  label: string
  color: Hex
  palette: Hex[]
}

export interface AdjustInfo {
  /** Name in OutfitItem.adjust. Values run from -1 to 1, 0 is as designed. */
  id: string
  label: string
  /** Words for the two ends. */
  ends: [string, string]
}

export interface GarmentInfo {
  id: string
  label: string
  slot: GarmentSlot
  /** Path for assetUrl. */
  thumbnail: string
  colours: ColourInfo[]
  adjustments: AdjustInfo[]
  /** False for pieces without a looser or tighter cut, such as shoes. */
  ease: boolean
  /** Whether another fabric can be chosen. */
  fabrics: boolean
  credit: string
}

const LENGTH: AdjustInfo = { id: 'length', label: 'Length', ends: ['Shorter', 'Longer'] }
const SLEEVES: AdjustInfo = { id: 'sleeves', label: 'Sleeves', ends: ['Shorter', 'Longer'] }
const SIZE: AdjustInfo = { id: 'size', label: 'Width', ends: ['Narrower', 'Wider'] }
const HEIGHT: AdjustInfo = { id: 'height', label: 'Seat', ends: ['Down the nose', 'Up the nose'] }
const TUCK: AdjustInfo = { id: 'tuck', label: 'Hem', ends: ['Over the waistband', 'Tucked in'] }

const LABELS: Record<string, [label: string, ...adjustments: AdjustInfo[]]> = {
  'classic-tee': ['Classic T-shirt', LENGTH],
  'relaxed-tee': ['Loose T-shirt', LENGTH, SLEEVES],
  'fitted-tee': ['Fitted T-shirt', LENGTH],
  'tank-top': ['Tank top'],
  'crew-long-sleeve': ['Long-sleeved T-shirt', LENGTH],
  'button-shirt': ['Button-up shirt', LENGTH],
  'check-shirt': ['Flannel shirt', LENGTH],
  'fitted-blouse': ['Fitted blouse'],
  'roll-neck': ['Roll-neck sweater'],
  'knit-sweater': ['Chunky sweater', SLEEVES],
  sweatshirt: ['Sweatshirt', SLEEVES],
  hoodie: ['Hoodie', LENGTH, SLEEVES],
  cardigan: ['Open cardigan'],
  blazer: ['Blazer'],
  'suit-jacket': ['Suit jacket with shirt and tie'],
  'field-jacket': ['Field jacket'],
  bomber: ['Bomber jacket'],
  'moto-jacket': ['Biker jacket', LENGTH, SLEEVES],
  'slim-jeans': ['Slim jeans'],
  'straight-jeans': ['Straight jeans'],
  chinos: ['Chinos', { id: 'length', label: 'Length', ends: ['Cropped', 'Full'] }],
  'tailored-trousers': ['Tailored trousers'],
  'wide-trousers': ['Wide-leg trousers', { id: 'width', label: 'Leg width', ends: ['Narrower', 'Wider'] }],
  'cargo-trousers': ['Cargo trousers', LENGTH],
  joggers: ['Joggers'],
  leggings: ['Leggings'],
  'chino-shorts': ['Chino shorts', LENGTH],
  'denim-shorts': ['Denim shorts', LENGTH],
  'pleated-skirt': ['Pleated skirt', LENGTH],
  'pencil-skirt': ['Pencil skirt', LENGTH],
  'flared-skirt': ['Flared skirt', LENGTH, { id: 'flare', label: 'Flare', ends: ['Straighter', 'Wider'] }],
  'midi-skirt': ['Satin midi skirt', LENGTH, { id: 'flare', label: 'Flare', ends: ['Straighter', 'Wider'] }],
  'jersey-dress': ['T-shirt dress', LENGTH],
  sundress: ['Sundress', LENGTH],
  'flared-dress': ['Tie-front dress', LENGTH],
  dungarees: ['Dungarees with T-shirt'],
  'high-tops': ['Canvas high-tops'],
  'low-tops': ['Canvas low-tops'],
  'leather-sneakers': ['Leather sneakers'],
  'leather-shoes': ['Leather lace-ups'],
  'dress-shoes': ['Dress shoes'],
  'lace-up-boots': ['Lace-up boots'],
  'crew-socks': ['Crew socks'],
  beanie: ['Beanie', { id: 'height', label: 'Brim', ends: ['Lower', 'Higher'] }, { id: 'slouch', label: 'Crown', ends: ['Close', 'Slouchy'] }],
  cap: ['Baseball cap', { id: 'height', label: 'Fit', ends: ['Lower', 'Higher'] }, { id: 'peak', label: 'Peak', ends: ['Flat', 'Curved'] }],
  fedora: ['Fedora'],
  glasses: ['Glasses', SIZE, HEIGHT],
  sunglasses: ['Sunglasses', SIZE, HEIGHT],
}

const CREDITS = {
  cut: 'Pattern: humanoit (MIT)',
  fitted: 'Model: MakeHuman community (CC0)',
  draft: '3DYou',
}

/** Slots without a looser or tighter cut. */
const FIXED: ReadonlySet<GarmentSlot> = new Set(['shoes', 'socks', 'glasses'])

function describe(recipe: Recipe): GarmentInfo {
  const [label, ...adjustments] = LABELS[recipe.id] ?? [recipe.id]
  return {
    id: recipe.id,
    label,
    slot: recipe.slot,
    thumbnail: `assets/wardrobe/thumbs/${recipe.id}.webp`,
    colours: recipe.slots.map(({ id, label: name, color, palette }) => ({ id, label: name, color, palette })),
    adjustments: recipe.tuck === undefined ? adjustments : [...adjustments, TUCK],
    ease: !FIXED.has(recipe.slot),
    fabrics: recipe.slot !== 'shoes' && recipe.slot !== 'glasses',
    credit: CREDITS[recipe.source.kind],
  }
}

const order = Object.keys(LABELS)

/** Everything on offer, in the order of the shelves. */
export const WARDROBE: readonly GarmentInfo[] = [...RECIPES].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map(describe)
