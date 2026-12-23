import type { Plane, Rgba } from '@/core/image'
import type { Expression } from '@/body/BodyModel'

/**
 * A square cut-out of the photo that a network looked at, resampled to size x size. Photo pixel =
 * (crop pixel / size) * 2 * half + centre - half.
 */
export interface Crop {
  cx: number
  cy: number
  half: number
}

/** Camera-space normals: x to the right of the photo, y up, z towards the camera. */
export interface NormalMap {
  width: number
  height: number
  /** xyz per pixel. */
  data: Float32Array
}

/** Per-pixel class probabilities, each 0..1, adding up to about 1. */
export interface ClassMap {
  background: Plane
  hair: Plane
  bodySkin: Plane
  faceSkin: Plane
  clothes: Plane
  /** Bags, headphones, glasses and other things a person carries. */
  other: Plane
}

/** Everything known about one square cut-out, on one pixel grid. */
export interface View {
  crop: Crop
  size: number
  image: Rgba
  /** Soft outline of the person, 0..1. */
  matte: Plane
  classes: ClassMap
  normals: NormalMap
}

export interface PosePoint {
  /** Photo pixels. */
  x: number
  y: number
  /** Metres from the hip centre: x right in the photo, y down, z away from the camera. */
  world: [number, number, number]
  visibility: number
}

export interface FaceResult {
  /** 478 points as photo pixels; z is depth on the same scale, negative towards the camera. */
  points: Float32Array
  expression: Expression
}

/** The part of the photo with the person in it, as sharp as the photo is. Pixel = (photo pixel - origin) x scale. */
export interface Detail {
  x: number
  y: number
  scale: number
  image: Rgba
}

/** The same face in a second photo, taken from closer. */
export interface Portrait {
  width: number
  height: number
  face: FaceResult
  head: View
  detail: Detail
  focal: number | null
}

/** Everything the networks report about the person in the photo. */
export interface Reading {
  width: number
  height: number
  /** The 33 MediaPipe pose points. */
  pose: PosePoint[]
  face: FaceResult | null
  /** 21 points each: x, y in photo pixels and relative depth. Named after the person's own sides. */
  hands: { l: Float32Array | null; r: Float32Array | null }
  body: View
  head: View
  detail: Detail
  /** Focal length as a multiple of the longer photo side, when the camera recorded it. */
  focal: number | null
  portrait?: Portrait | null
}

/** A person found in the photo, for choosing between several. */
export interface PersonBox {
  x: number
  y: number
  width: number
  height: number
}
