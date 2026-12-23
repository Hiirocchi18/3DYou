/** Expressions built from the 52 face units, and names for the units that people understand. */
import type { Expression } from '@/body/BodyModel'
import { FACE_UNITS, type FaceUnit } from '@/body/sliders'

/** A unit without "Left" or "Right" stands for both sides. */
const both = (units: Record<string, number>): Expression =>
  Object.fromEntries(Object.entries(units).flatMap(([name, v]) => ((FACE_UNITS as readonly string[]).includes(name) ? [[name, v]] : [[`${name}Left`, v], [`${name}Right`, v]])))

export const EXPRESSIONS: readonly { id: string; label: string; units: Expression }[] = [
  { id: 'none', label: 'None', units: {} },
  { id: 'smile', label: 'Soft smile', units: both({ mouthSmile: 0.42, cheekSquint: 0.2, eyeSquint: 0.12, mouthDimple: 0.15 }) },
  { id: 'big-smile', label: 'Big smile', units: both({ mouthSmile: 0.85, mouthUpperUp: 0.38, mouthLowerDown: 0.22, cheekSquint: 0.5, eyeSquint: 0.32, jawOpen: 0.06 }) },
  { id: 'laugh', label: 'Laughing', units: both({ mouthSmile: 0.9, mouthUpperUp: 0.4, jawOpen: 0.42, cheekSquint: 0.7, eyeSquint: 0.55, browInnerUp: 0.15 }) },
  { id: 'surprise', label: 'Surprised', units: both({ browInnerUp: 0.75, browOuterUp: 0.7, eyeWide: 0.6, jawOpen: 0.34, mouthFunnel: 0.22 }) },
  { id: 'curious', label: 'Curious', units: { browInnerUp: 0.2, browOuterUpLeft: 0.8, browDownRight: 0.25, mouthSmileLeft: 0.22, eyeWideLeft: 0.15 } },
  { id: 'focus', label: 'Focused', units: both({ browDown: 0.5, eyeSquint: 0.36, mouthPress: 0.3 }) },
  { id: 'serious', label: 'Serious', units: both({ browDown: 0.24, mouthPress: 0.22, mouthFrown: 0.12 }) },
  { id: 'wistful', label: 'Wistful', units: both({ browInnerUp: 0.65, mouthFrown: 0.32, eyeSquint: 0.15, eyeLookDown: 0.15 }) },
  { id: 'wink', label: 'Wink', units: { eyeBlinkRight: 1, cheekSquintRight: 0.6, mouthSmileRight: 0.62, mouthSmileLeft: 0.4, browOuterUpLeft: 0.2 } },
  { id: 'kiss', label: 'Kiss', units: both({ mouthPucker: 0.85, mouthFunnel: 0.15, eyeSquint: 0.15 }) },
  { id: 'doubt', label: 'Doubtful', units: { browDownLeft: 0.45, browOuterUpRight: 0.55, mouthLeft: 0.35, mouthPressLeft: 0.4, mouthPressRight: 0.2, eyeSquintLeft: 0.3 } },
]

const WORDS: Record<string, string> = {
  browDown: 'Lower brow', browInnerUp: 'Raise inner brows', browOuterUp: 'Raise outer brow', cheekPuff: 'Puff the cheeks', cheekSquint: 'Raise cheek',
  eyeBlink: 'Close eye', eyeLookDown: 'Look down', eyeLookIn: 'Look inwards', eyeLookOut: 'Look outwards', eyeLookUp: 'Look up', eyeSquint: 'Narrow eye', eyeWide: 'Widen eye',
  jawForward: 'Jaw forward', jawOpen: 'Open the jaw', jaw: 'Jaw to the', mouthClose: 'Close lips over open jaw', mouthDimple: 'Dimple', mouthFrown: 'Mouth corner down', mouthFunnel: 'Rounded lips',
  mouthLowerDown: 'Lower lip down', mouthPress: 'Press lips', mouthPucker: 'Pucker', mouthRollLower: 'Roll lower lip in', mouthRollUpper: 'Roll upper lip in', mouthShrugLower: 'Push lower lip up',
  mouthShrugUpper: 'Push upper lip up', mouthSmile: 'Smile', mouthStretch: 'Stretch mouth', mouthUpperUp: 'Upper lip up', mouth: 'Mouth to the', noseSneer: 'Wrinkle nose', tongueOut: 'Tongue out',
}

export function unitLabel(unit: FaceUnit): string {
  if (WORDS[unit]) return WORDS[unit]
  const side = unit.endsWith('Left') ? 'left' : 'right'
  const stem = WORDS[unit.replace(/(Left|Right)$/, '')]
  return stem.endsWith('to the') ? `${stem} ${side}` : `${stem}, ${side}`
}

export const UNIT_GROUPS: readonly { label: string; units: FaceUnit[] }[] = [
  { label: 'Brows', units: FACE_UNITS.filter((u) => u.startsWith('brow')) },
  { label: 'Eyes', units: FACE_UNITS.filter((u) => u.startsWith('eye')) },
  { label: 'Cheeks and nose', units: FACE_UNITS.filter((u) => /^(cheek|nose)/.test(u)) },
  { label: 'Mouth', units: FACE_UNITS.filter((u) => u.startsWith('mouth')) },
  { label: 'Jaw and tongue', units: FACE_UNITS.filter((u) => /^(jaw|tongue)/.test(u)) },
]
