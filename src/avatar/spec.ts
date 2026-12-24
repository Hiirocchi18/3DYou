/**
 * The avatar document: everything a person can change, as plain JSON. The studio edits it, undo keeps
 * copies of it, projects store it and the 3D view follows it. Measured data that is too large for JSON (the
 * scan of the photo, extra textures) lives in a Scan and is referenced by id.
 */
import { averageShape, type BodyShape, type Expression } from '@/body/BodyModel'
import type { Side } from '@/body/skeleton'
import type { HairKind } from '@/hair/kind'

/** sRGB hex colour, for example "#8a4b2f". */
export type Hex = `#${string}`

export interface SkinSpec {
  /** 'photo' uses the scan, otherwise the id of a skin in the skin catalogue. */
  source: string
  /** Changes on top of the source, -1 to 1. 0 keeps the measured colour. */
  lightness: number
  warmth: number
  saturation: number
  /** 0 keeps every pore and mark, 1 is even skin. */
  smooth: number
  /** 0 matte to 1 dewy. */
  shine: number
  /** Strength of the fine relief (pores, creases), 0 to 2. */
  relief: number
  blush: number
  freckles: number
}

export interface EyeSpec {
  /** Null keeps the colour measured in the photo. */
  color: Hex | null
  /** 0 to 1. */
  brightness: number
  pupil: number
  catchlight: number
}

export interface MakeupSpec {
  lips: { color: Hex; amount: number; gloss: number }
  shadow: { color: Hex; amount: number }
  liner: { color: Hex; amount: number }
  lashes: number
  brows: { color: Hex | null; amount: number }
}

export interface HairSpec {
  /** 'photo', 'none' or the id of a style in the hair catalogue. */
  style: string
  /** For the hair of the photo: 'photo' keeps it as it was read, a kind grows it again when it was read wrongly. */
  kind: HairKind | 'photo'
  /** Null keeps the colour measured in the photo or the style's own colour. */
  color: Hex | null
  tips: Hex | null
  /** Share of light strands, 0 to 1. */
  highlights: number
  grey: number
  /** Relative to the style, -1 to 1. */
  length: number
  volume: number
  curl: number
  frizz: number
  thickness: number
  shine: number
  /** Moves with the body. */
  physics: boolean
  /** 'photo', 'none' or the id of a beard style. */
  beard: string
  /** 'photo' keeps the brows in the skin texture. */
  brows: string
}

export interface OutfitItem {
  /** 'photo:top', 'photo:bottom', … for clothes measured in the photo, otherwise a wardrobe id. */
  garment: string
  /** Null keeps the garment's own cloth. */
  fabric: string | null
  /** Colours by part of the garment, for example { main: '#1f3d6b', trim: '#ffffff' }. */
  colors: Record<string, Hex>
  /** Tight to loose, -1 to 1. */
  ease: number
  /** Hem and sleeve changes the garment offers, by name, -1 to 1. */
  adjust: Record<string, number>
}

export interface MotionSpec {
  /** 'photo' holds the pose of the photo, 'pose' holds a custom pose, otherwise a clip id. */
  clip: string
  playing: boolean
  speed: number
  /** Id of a Handcraft hand animation for each hand, or null to follow the clip. */
  hands: Record<Side, string | null>
  /** Rotation offsets by bone name, as rotation vectors in the bone's own frame. */
  adjust: Partial<Record<string, [number, number, number]>>
  breathing: number
  /** Cloth and hair react to movement. */
  physics: boolean
}

export interface FaceSpec {
  /** Units set by hand or by a preset, 0 to 1. */
  expression: Expression
  /** Share of the photo's own expression that is kept, 0 to 1. */
  photo: number
  blink: boolean
  /** 'camera' follows the viewer, 'ahead' looks straight on, 'photo' keeps the gaze of the photo. */
  gaze: 'camera' | 'ahead' | 'photo'
}

export interface SceneSpec {
  /** Id of a light set. 'photo' reproduces the light measured in the photo. */
  light: string
  /** Turns the lights around the avatar, in radians. */
  turn: number
  exposure: number
  /** Id of a backdrop, or a plain colour. */
  backdrop: string
  /** 0 to 1: lens blur of the backdrop, film grain, vignette. */
  depth: number
  grain: number
  vignette: number
}

export interface AvatarSpec {
  version: 1
  name: string
  /** Id of the scan this avatar was built from, or null for one made without a photo. */
  scan: string | null
  body: BodyShape
  /** Share of the scan's measured offsets that is applied on top of the controls, 0 to 1. */
  likeness: number
  skin: SkinSpec
  eyes: EyeSpec
  makeup: MakeupSpec
  hair: HairSpec
  /** From the skin outwards. */
  outfit: OutfitItem[]
  motion: MotionSpec
  face: FaceSpec
  scene: SceneSpec
}

export const wear = (garment: string, changes: Partial<OutfitItem> = {}): OutfitItem => ({ garment, fabric: null, colors: {}, ease: 0, adjust: {}, ...changes })

/** An avatar made without a photo. */
export const newAvatar = (): AvatarSpec => ({
  version: 1,
  name: 'My avatar',
  scan: null,
  body: averageShape(),
  likeness: 1,
  skin: { source: 'skin-1', lightness: 0, warmth: 0, saturation: 0, smooth: 0, shine: 0.35, relief: 1, blush: 0, freckles: 0 },
  eyes: { color: null, brightness: 0.5, pupil: 0.5, catchlight: 0.7 },
  makeup: {
    lips: { color: '#a8433f', amount: 0, gloss: 0.3 },
    shadow: { color: '#7a5a4a', amount: 0 },
    liner: { color: '#1a1412', amount: 0 },
    lashes: 0.5,
    brows: { color: null, amount: 0 },
  },
  hair: { style: 'short-crop', kind: 'photo', color: '#3a271b', tips: null, highlights: 0.15, grey: 0, length: 0, volume: 0, curl: 0, frizz: 0.2, thickness: 0, shine: 0.5, physics: true, beard: 'none', brows: 'photo' },
  outfit: [],
  motion: { clip: 'idle', playing: true, speed: 1, hands: { l: null, r: null }, adjust: {}, breathing: 0.6, physics: true },
  face: { expression: {}, photo: 1, blink: true, gaze: 'camera' },
  scene: { light: 'studio', turn: 0, exposure: 0, backdrop: 'wall', depth: 0.3, grain: 0, vignette: 0 },
})
