/** One axis of an accessory grows with the distance between two base vertices. `size` is that distance in metres on the body it was made for. */
export interface AxisScaleData {
  a: number
  b: number
  size: number
}

/** Header of assets/head/head.pack. Written by tools/build-head.ts, read by HeadParts. */
export interface HeadPackData {
  /** Accessories bound to the base mesh; their arrays are `<id>.ids`, `.weights`, `.offsets`, `.uvs`, `.tris`. */
  parts: Record<string, { scale: [AxisScaleData | null, AxisScaleData | null, AxisScaleData | null] }>
  /** Brow shapes in the order of the cells in brows.webp (three columns, first row on top). */
  brows: { id: string; label: string }[]
  /** Vertices per eyelid loop. Loops run from the inner towards the outer side of the lid rim. */
  lidLoop: number
  /** First loop vertex at the inner and at the outer corner of the eye: lower lid between them going round. */
  corners: { inner: number; outer: number }
  /** Texture space of the face masks: left, bottom, width, height. */
  faceRect: [number, number, number, number]
  /** Metres per texture unit on the head and on the body, for detail that must keep its size. */
  uvScale: { head: number; body: number }
}

/** The planes of masks.webp, four per row, 1024 px each. */
export const MASK_SIZE = 1024
export const MASK_PLANES = ['thin', 'open', 'rough', 'scatter', 'lips', 'shadow', 'liner', 'brow', 'scalp', 'blush', 'freckles', 'nails'] as const
export type MaskPlane = (typeof MASK_PLANES)[number]
