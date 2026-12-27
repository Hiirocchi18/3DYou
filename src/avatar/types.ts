/** Runtime data that the modules hand to each other. See docs/ARCHITECTURE.md for who owns what. */
import type { BodyModel, BodyShape, Expression } from '@/body/BodyModel'
import type { Pose, Side } from '@/body/skeleton'
import type { Plane, Rgba } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import type { Quat, Vec3 } from '@/core/vec'
import type { View } from '@/photo/types'
import type { OutfitItem } from './spec'

/**
 * A mesh bound to the shared skeleton, at rest on the current body: metres, soles on y = 0, facing +Z.
 * Skin, clothes, shoes, teeth and lashes all use it.
 */
export interface RigMesh {
  positions: Float32Array
  normals: Float32Array
  /** v points up. */
  uvs: Float32Array
  indices: Uint32Array
  /** Four indices per vertex into the 52 posed bones followed by the 4 twist helpers. */
  bones: Uint16Array
  /** Four per vertex, adding up to 1. */
  weights: Float32Array
}

/**
 * Texture maps on one set of UVs. Colour is sRGB without the light of the photo (albedo); alpha is
 * coverage. Normals are in tangent space with green up, for frames derived from UV gradients the way
 * three.js does it when a mesh has no tangents. The maps of the skin use every channel, see docs/PHOTO.md.
 */
export interface SurfaceMaps {
  color: Rgba
  normal: Rgba | null
  /** Green: roughness. Blue: occlusion. On skin all four say what the photo's own light does there. */
  extra: Rgba | null
  /** Clothes of a photo: what its light did at each place beyond the smooth light, per channel, see src/bake/lit.ts. */
  light?: Rgba | null
  /** Glasses of a photo: what it shows on them, as the colour that would look so in its smooth light. Halved, see `MOST_SEEN`. */
  seen?: Rgba | null
}

export type GarmentSlot = 'top' | 'bottom' | 'dress' | 'outer' | 'shoes' | 'socks' | 'hat' | 'glasses' | 'accessory'

/** Look of one cloth. Numbers are 0 to 1 unless stated. */
export interface Fabric {
  id: string
  label: string
  /** Procedural weave or print the shader knows, for example 'denim', 'twill', 'jersey', 'rib', 'knit', 'leather', 'satin'. */
  weave: string
  roughness: number
  /** Soft rim of fibres (wool, velvet). */
  sheen: number
  /** Thread relief. */
  bump: number
  /** Repeats of the weave per metre. */
  scale: number
  metalness: number
  /** Below 1 for lace and mesh over the base layer. */
  opacity: number
  /** Mass per area relative to jersey, and resistance to bending, for the cloth simulation. */
  weight: number
  stiffness: number
}

export interface GarmentPart {
  /** Name of the colour slot, such as 'main', 'trim' or 'sole'. */
  id: string
  label: string
  mesh: RigMesh
  fabric: Fabric
  color: string
  /** Measured or drawn textures. Without them the shader draws fabric and colour. */
  maps?: SurfaceMaps
  /** Both faces are visible (open jackets, hems, skirts). */
  twoSided: boolean
  /** Share of the light it gets in the light of the photo, see `ScanGarment`. */
  exposed?: number
}

/** One wearable item fitted to one body. */
export interface FittedGarment {
  id: string
  slot: GarmentSlot
  /** Items with a higher layer lie outside those with a lower one. */
  layer: number
  parts: GarmentPart[]
  /** 1 for each of the 13380 skin vertices that this item covers completely, so the skin can be left out below it. */
  hides: Uint8Array
  /** Replaces the plain shoulders or legs of the base layer when true. */
  covers: { top: boolean; bottom: boolean }
}

/** A lamp, a window or the sun, mirrored in an eye. */
export interface Glint {
  /** Direction of the light in the avatar's world. */
  towards: Vec3
  /** Its colour times the size of the reflection on the eye in square millimetres. */
  power: Vec3
}

/** Clothes measured in the photo, stored as offsets from the body so that they follow every shape change. */
export interface ScanGarment {
  id: string
  label: string
  slot: GarmentSlot
  layer: number
  /** Three base mesh vertices and weights per garment vertex (indices up to VERTS, helper surfaces included). */
  bindIds: Uint16Array
  bindWeights: Float32Array
  /** Offset at rest from the bound point, in metres, in the rest frame of the body. */
  offsets: Float32Array
  uvs: Float32Array
  indices: Uint32Array
  bones: Uint16Array
  weights: Float32Array
  maps: SurfaceMaps
  roughness: number
  /** Glasses: their triangles from the index `from` on are lenses, which hide so much of what is behind them. Their directions at rest are exact. */
  glass?: { from: number; normals: Float32Array; opacity: number; metal: boolean }
  /** Share of the photo's light that shows the cloth as the photo does, 1 if left out. White cloth in the sun is brighter than any picture. */
  exposed?: number
}

/**
 * Hair as polylines with a fixed number of points, from root to tip, at rest on the current body. Used for
 * every hair source: photo, library and converted meshes.
 */
export interface Strands {
  count: number
  points: number
  /** xyz per point. */
  positions: Float32Array
  /** Linear RGB, 8 bit, per point. */
  colors: Uint8Array
  /** Radius at the root in metres, per strand. */
  radii: Float32Array
  /** The scalp triangle (three base mesh vertices) each root grows from. */
  roots: Uint16Array
}

/** One view of the person with what the networks and the surface solver found, all on one square pixel grid. */
export interface PhotoSurface {
  view: View
  /** The photo's camera expressed in the pixels of this grid. */
  camera: PhotoCamera
  /** Distance in metres along the view axis to the visible surface (skin, cloth or hair), 0 outside the person. */
  depth: Plane
}

/** What the hair module needs to grow strands that look like the hair in the photo. */
export interface PhotoHairInput {
  model: BodyModel
  /** Head and shoulders at high resolution. */
  head: PhotoSurface
  /** The whole person, for hair that hangs below the head view. */
  body: PhotoSurface
  /** Base vertices (19158 x 3) in the space of the photo's camera: at the origin, looking down -Z, Y up, metres. */
  posed: Float32Array
  /** The same vertices at rest: soles on y = 0, facing +Z, neutral face. Strands are returned in this space. */
  rest: Float32Array
  /** 56 skin matrices (column-major) that take rest to posed. */
  matrices: Float32Array
  /** Light in the photo as 9 spherical harmonics per colour channel in camera space, or null when unknown. */
  light: Float32Array | null
}

/** Everything measured in one photo. Built once by the reconstruction, stored with the project. */
export interface Scan {
  id: string
  /** The upright photo, at most 1600 pixels on its longer side, for comparing. Opaque sRGB. */
  photo: Rgba
  /** Fitted controls. AvatarSpec.body starts from them. */
  shape: BodyShape
  /** The person said how the body is built, so that nothing in the photo may tell otherwise, see fit/figure.ts. */
  framed?: boolean
  /** Offsets in metres on the 19158 base vertices at rest that the controls cannot express. */
  residual: Float32Array
  /** What the photo shows: pose, face and view. */
  pose: Pose
  expression: Expression
  /** Eye turn in radians: right for the avatar's own left (yaw), up (pitch). */
  gaze: { yaw: number; pitch: number }
  camera: PhotoCamera & { position: Vec3; rotation: Quat }
  /** Light in the photo as 9 spherical harmonics per colour channel, in the avatar's world frame; `shadeWith` in render/ defines them. */
  light: Float32Array
  body: SurfaceMaps
  /**
   * `lashes` tells how dense and dark the line of lashes on the upper lids is, from 0 to 1. A half is usual. `pupil` is the
   * radius of the pupils as a share of the iris.
   */
  eyes: { iris: Vec3; rim: Vec3; white: Vec3; lashes?: number; pupil?: number }
  /**
   * Per colour channel: the share of the photo's light that gets past the lids to either eye, the left one first; how teeth,
   * and the tongue and cheeks behind them, look in the photo against usual ones in the light that gets between the lips, and
   * what teeth keep of that in any other light. Then what shines on either cornea, and how the rest of the light lies on
   * either eye (EYE_CHART in body/eyes.ts).
   */
  shade?: { eyes: [Vec3, Vec3]; mouth: Vec3; deep?: Vec3; enamel?: Vec3; glints: [Glint | null, Glint | null]; looks?: [Rgba | null, Rgba | null] }
  /** Mean colours (linear RGB) measured in the photo. */
  tones: { skin: Vec3; lips: Vec3; hair: Vec3; brows: Vec3 }
  garments: ScanGarment[]
  /** From the wardrobe, instead of what the photo shows but not well enough to copy it. */
  spare?: OutfitItem[]
  hair: Strands | null
  beard: Strands | null
  /** Remarks for the person, for example that the feet were outside the photo. */
  notes: ScanNote[]
}

export type ScanNote = 'feet-hidden' | 'legs-hidden' | 'hands-hidden' | 'face-small' | 'face-hidden' | 'side-view' | 'back-view' | 'low-resolution' | 'hat' | 'mask' | 'dark-glasses' | 'close-up-unused'

/** What the motion module returns for every frame. */
export interface Performance {
  pose: Pose
  /** Face units the clip or the idle behaviour adds (blinks, visemes), 0 to 1. */
  face: Expression
  /** Eye turn in radians on top of the head. */
  gaze: { yaw: number; pitch: number }
  /** Whether each foot is planted, for contact shadows and cloth. */
  planted: Record<Side, boolean>
}
