/**
 * Hands behind a hat. A forearm that points at the camera and one that points away from it look the same in the photo, and
 * without a hand in sight nothing tells which it is, except the hat that hides the hand: then it lies behind the head.
 */
import { BONE, PARENT, type WorldPose } from '@/body/skeleton'
import { samplePlane } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import { add, cross, dot, len, mul, qFromVector, qMul, qUnit, rotate, sub, unit, type Vec3 } from '@/core/vec'
import type { Hat } from '@/photo/hat'
import type { Reading } from '@/photo/types'
import { project } from './human'

/** Metres that the hand moves further back than the mirror image, so that its fingers do not come through the brim. */
const ROOM = 0.07

const within = (bone: number, top: number): boolean => bone === top || (PARENT[bone] >= 0 && within(PARENT[bone], top))

/** Turns forearms whose hands are lost behind the hat away from the camera, which stands at the origin. Changes `world` in place. */
export function armsBehindHat(world: WorldPose, camera: PhotoCamera, hat: Hat, hands: Reading['hands']): void {
  const { crop, size } = hat.view
  const k = size / (2 * crop.half)
  const shown = (p: Vec3) => {
    const [x, y] = project(camera, p)
    const [u, v] = [(x - crop.cx + crop.half) * k, (y - crop.cy + crop.half) * k]
    return u < 0 || v < 0 || u >= size || v >= size ? 0 : samplePlane(hat.mask, u, v)
  }
  for (const side of ['l', 'r'] as const) {
    if (hands[side]) continue
    const [elbow, wrist] = [BONE[`lowerarm_${side}`], BONE[`hand_${side}`]]
    const from = world.p[elbow]
    const fore = sub(world.p[wrist], from)
    // the hand goes on where the forearm points
    if (![1, 1.2, 1.4].some((t) => shown(add(from, mul(fore, t))) > 0.5)) continue
    const away = unit(from)
    const deep = dot(fore, away)
    if (deep >= 0) continue
    const turned = mul(unit(sub(fore, mul(away, 2 * deep - ROOM))), len(fore))
    const axis = cross(fore, turned)
    if (len(axis) < 1e-9) continue
    const turn = qFromVector(mul(unit(axis), Math.atan2(len(axis), dot(fore, turned))))
    for (let bone = 0; bone < PARENT.length; bone++) {
      if (!within(bone, elbow)) continue
      world.p[bone] = add(from, rotate(turn, sub(world.p[bone], from)))
      world.q[bone] = qUnit(qMul(turn, world.q[bone]))
    }
  }
}
