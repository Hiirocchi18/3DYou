/**
 * On phones and slower computers the shade that arms throw on the chest is worked out for poses that rest. A movement never
 * rests: someone who walked off with folded arms in the photo would keep the black print of these arms on the jacket. So the
 * shade is asked for again every few seconds, whenever the hands are somewhere else.
 */
import { BONE } from '@/body/skeleton'

/** Seconds from the start of a movement until it has left the pose before it, and between two questions after that. */
const FIRST = 0.6
const PAUSE = 2.5
/** How far a hand has to be from where it was, in metres. */
const FAR = 0.1

const HANDS = [BONE.hand_l, BONE.hand_r]

export class FreshShade {
  private wait = FIRST
  private readonly asked = new Float32Array(HANDS.length * 3)

  /** Another movement begins. */
  begin(): void {
    this.wait = FIRST
    this.asked.fill(1e3)
  }

  /** Once per picture of a movement, with the matrices of the 56 bones. True when it is time to ask. */
  due(dt: number, matrices: ArrayLike<number>): boolean {
    this.wait -= dt
    if (this.wait > 0) return false
    const at = (hand: number, axis: number) => matrices[HANDS[hand] * 16 + 12 + axis]
    let far = false
    for (let hand = 0; hand < HANDS.length; hand++) {
      const k = hand * 3
      far ||= Math.hypot(at(hand, 0) - this.asked[k], at(hand, 1) - this.asked[k + 1], at(hand, 2) - this.asked[k + 2]) > FAR
    }
    if (!far) return false
    for (let hand = 0; hand < HANDS.length; hand++) for (let axis = 0; axis < 3; axis++) this.asked[hand * 3 + axis] = at(hand, axis)
    this.wait = PAUSE
    return true
  }
}
