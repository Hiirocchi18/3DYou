/** Types for the unmodified upstream module. Added by 3DYou, see ../ORIGIN.md. */
import type { HandBank, HandTrack } from './glb.js'
export interface HandAdapter {
  /** One take on the destination: 15 finger curves, or 16 with the wrist first. Values are local xyzw rotations. */
  track(name: string, includeWrist?: boolean): HandTrack
  names: Record<string, string>
}
export function adapter(bank: HandBank, destination: HandBank, side: 'l' | 'r', options?: { map?: Record<string, string | number>; keepRest?: boolean; fit?: boolean }): HandAdapter
