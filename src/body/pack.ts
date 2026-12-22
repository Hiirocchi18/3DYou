/** What tools/build-body.ts stores in the header of body.pack. */
export interface BodyPackData {
  /** Macro target names, in the row order of `coefficients`. */
  macros: string[]
  rank: number
  /** Quantisation steps in decimetres. */
  step: number
  detailStep: number
  /** Shape control ids, two sparse shapes each (negative, positive), followed by the face units. */
  sliders: string[]
  units: string[]
  /** Vertices whose average is the joint position. */
  joints: Record<string, number[]>
}
