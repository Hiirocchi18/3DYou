/**
 * Every shape control beyond the overall build. The asset builder, the sliders in the studio and the photo
 * fit all read this one table. A control runs from -1 to 1 (0 to 1 when it has no negative side) and moves
 * the matching MakeHuman targets. "?" in a path stands for both sides, l and r.
 */

export type SliderGroup = 'torso' | 'neck' | 'arms' | 'legs' | 'hands' | 'head' | 'forehead' | 'brows' | 'eyes' | 'nose' | 'mouth' | 'cheeks' | 'chin' | 'ears'

export interface ShapeSlider {
  id: string
  label: string
  group: SliderGroup
  /** Target path for negative values, without the file ending. */
  neg?: string
  pos: string
  /** What the two ends mean, shown beside the control. */
  ends?: [string, string]
}

const table = (group: SliderGroup, folder: string, rows: [id: string, label: string, stem: string, neg: string, pos: string, ends?: [string, string]][]): ShapeSlider[] =>
  rows.map(([id, label, stem, neg, pos, ends]) => ({ id, label, group, neg: neg ? `${folder}/${stem}${neg}` : undefined, pos: `${folder}/${stem}${pos}`, ends }))

const D = '-decr'
const I = '-incr'

export const SLIDERS: readonly ShapeSlider[] = [
  ...table('torso', 'torso', [
    ['shoulders', 'Shoulder width', 'measure-shoulder-dist', D, I],
    ['chest', 'Chest', 'measure-bust-circ', D, I],
    ['underbust', 'Rib cage', 'measure-underbust-circ', D, I],
    ['waist', 'Waist', 'measure-waist-circ', D, I],
    ['hips', 'Hips', 'measure-hips-circ', D, I],
    ['torsoLength', 'Torso length', 'measure-napetowaist-dist', D, I],
    ['hipDrop', 'Waist to hip', 'measure-waisttohip-dist', D, I],
    ['taper', 'Taper', 'torso-vshape', D, I, ['straight', 'V-shape']],
    ['torsoDepth', 'Torso depth', 'torso-scale-depth', D, I],
    ['torsoWidth', 'Torso breadth', 'torso-scale-horiz', D, I],
    ['pecs', 'Chest muscle', 'torso-muscle-pectoral', D, I],
    ['lats', 'Back muscle', 'torso-muscle-dorsi', D, I],
  ]),
  ...table('torso', 'stomach', [
    ['belly', 'Belly', 'stomach-pregnant', D, I],
    ['abs', 'Stomach tone', 'stomach-tone', D, I],
  ]),
  ...table('torso', 'hip', [
    ['hipWidth', 'Hip breadth', 'hip-scale-horiz', D, I],
    ['hipDepth', 'Hip depth', 'hip-scale-depth', D, I],
  ]),
  ...table('torso', 'buttocks', [['seat', 'Seat', 'buttocks-volume', D, I]]),
  ...table('neck', 'neck', [
    ['neckGirth', 'Neck girth', 'measure-neck-circ', D, I],
    ['neckLength', 'Neck length', 'measure-neck-height', D, I],
    ['neckWidth', 'Neck width', 'neck-scale-horiz', D, I],
    ['neckDepth', 'Neck depth', 'neck-scale-depth', D, I],
    ['neckTilt', 'Neck position', 'neck-trans', '-backward', '-forward', ['back', 'forward']],
    ['underChin', 'Under the chin', 'neck-double', D, I],
  ]),
  ...table('arms', 'arms', [
    ['upperArmLength', 'Upper arm length', 'measure-upperarm-length', D, I],
    ['forearmLength', 'Forearm length', 'measure-lowerarm-length', D, I],
    ['upperArmGirth', 'Upper arm girth', 'measure-upperarm-circ', D, I],
    ['forearmGirth', 'Forearm girth', '?-lowerarm-fat', D, I],
    ['armMuscle', 'Arm muscle', '?-upperarm-muscle', D, I],
    ['shoulderMuscle', 'Shoulder muscle', '?-upperarm-shoulder-muscle', D, I],
  ]),
  ...table('legs', 'legs', [
    ['thighLength', 'Thigh length', 'measure-upperleg-height', D, I],
    ['shinLength', 'Lower leg length', 'measure-lowerleg-height', D, I],
    ['thighGirth', 'Thigh girth', 'measure-thigh-circ', D, I],
    ['kneeGirth', 'Knee girth', 'measure-knee-circ', D, I],
    ['calfGirth', 'Calf girth', 'measure-calf-circ', D, I],
    ['thighMuscle', 'Thigh muscle', '?-upperleg-muscle', D, I],
    ['calfMuscle', 'Calf muscle', '?-lowerleg-muscle', D, I],
    ['legLine', 'Leg line', '?-leg-valgus', D, I, ['bowed', 'knees in']],
  ]),
  ...table('legs', 'feet', [
    ['ankleGirth', 'Ankle girth', 'measure-ankle-circ', D, I],
    ['footSize', 'Foot size', '?-foot-scale', D, I],
    ['footWidth', 'Foot width', '?-foot-scale-horiz', D, I],
  ]),
  ...table('hands', 'hands', [
    ['handSize', 'Hand size', '?-hand-scale', D, I],
    ['fingerLength', 'Finger length', '?-hand-fingers-length', D, I],
    ['fingerGirth', 'Finger thickness', '?-hand-fingers-diameter', D, I],
    ['wristGirth', 'Wrist girth', 'measure-wrist-circ', D, I],
  ]),
  ...table('head', 'head', [
    ['headWidth', 'Head width', 'head-scale-horiz', D, I],
    ['headHeight', 'Head height', 'head-scale-vert', D, I],
    ['headDepth', 'Head depth', 'head-scale-depth', D, I],
    ['headBack', 'Back of the head', 'head-back-scale-depth', D, I],
    ['headFat', 'Fullness', 'head-fat', D, I],
    ['headOval', 'Oval', 'head-oval', '', ''],
    ['headRound', 'Round', 'head-round', '', ''],
    ['headSquare', 'Square', 'head-square', '', ''],
    ['headRectangular', 'Rectangular', 'head-rectangular', '', ''],
    ['headTriangular', 'Wide jaw', 'head-triangular', '', ''],
    ['headHeart', 'Heart', 'head-invertedtriangular', '', ''],
    ['headDiamond', 'Diamond', 'head-diamond', '', ''],
  ]),
  ...table('forehead', 'forehead', [
    ['foreheadHeight', 'Height', 'forehead-scale-vert', D, I],
    ['foreheadSlope', 'Slope', 'forehead-trans', '-backward', '-forward', ['sloping', 'upright']],
    ['foreheadCurve', 'Curve', 'forehead-nubian', D, I],
    ['temples', 'Temples', 'forehead-temple', D, I],
  ]),
  ...table('brows', 'eyebrows', [
    ['browHeight', 'Height', 'eyebrows-trans', '-down', '-up'],
    ['browAngle', 'Angle', 'eyebrows-angle', '-down', '-up'],
    ['browRidge', 'Brow ridge', 'eyebrows-trans', '-backward', '-forward'],
  ]),
  ...table('eyes', 'eyes', [
    ['eyeSize', 'Size', '?-eye-scale', D, I],
    ['eyeSpacing', 'Spacing', '?-eye-trans', '-in', '-out', ['close', 'wide']],
    ['eyeLevel', 'Level', '?-eye-trans', '-down', '-up'],
    ['eyeInner', 'Inner opening', '?-eye-height1', D, I],
    ['eyeMiddle', 'Middle opening', '?-eye-height2', D, I],
    ['eyeOuter', 'Outer opening', '?-eye-height3', D, I],
    ['eyeInnerWidth', 'Inner corner reach', '?-eye-push1', '-in', '-out'],
    ['eyeOuterWidth', 'Outer corner reach', '?-eye-push2', '-in', '-out'],
    ['eyeInnerCorner', 'Inner corner height', '?-eye-corner1', '-down', '-up'],
    ['eyeOuterCorner', 'Outer corner height', '?-eye-corner2', '-down', '-up'],
    ['eyeFoldInner', 'Inner fold', '?-eye-epicanthus', '-out', '-in'],
    ['lidFold', 'Lid fold', '?-eye-eyefold', '-concave', '-convex', ['deep', 'full']],
    ['lidFoldHeight', 'Lid fold height', '?-eye-eyefold', '-down', '-up'],
    ['lidFoldAngle', 'Lid fold angle', '?-eye-eyefold-angle', '-down', '-up'],
    ['eyeBags', 'Under the eyes', '?-eye-bag', D, I],
  ]),
  ...table('nose', 'nose', [
    ['noseLength', 'Length', 'nose-scale-vert', D, I],
    ['noseWidth', 'Width', 'nose-scale-horiz', D, I],
    ['noseDepth', 'Projection', 'nose-scale-depth', D, I],
    ['noseLevel', 'Level', 'nose-trans', '-down', '-up'],
    ['noseBridge', 'Bridge width', 'nose-width1', D, I],
    ['noseMiddle', 'Middle width', 'nose-width2', D, I],
    ['noseLower', 'Lower width', 'nose-width3', D, I],
    ['noseCurve', 'Curve', 'nose-curve', '-concave', '-convex', ['scooped', 'curved']],
    ['noseHump', 'Hump', 'nose-hump', D, I],
    ['noseRoot', 'Root', 'nose-greek', D, I],
    ['noseVolume', 'Volume', 'nose-volume', D, I],
    ['noseTip', 'Tip', 'nose-point', '-down', '-up'],
    ['noseTipWidth', 'Tip width', 'nose-point-width', D, I],
    ['noseBase', 'Base', 'nose-base', '-down', '-up'],
    ['nostrilWidth', 'Nostril width', 'nose-nostrils-width', D, I],
    ['nostrilAngle', 'Nostril angle', 'nose-nostrils-angle', '-down', '-up'],
    ['nostrilFlare', 'Nostril flare', 'nose-flaring', D, I],
    ['septum', 'Septum', 'nose-septumangle', D, I],
  ]),
  ...table('mouth', 'mouth', [
    ['mouthWidth', 'Width', 'mouth-scale-horiz', D, I],
    ['mouthHeight', 'Fullness', 'mouth-scale-vert', D, I],
    ['mouthDepth', 'Projection', 'mouth-scale-depth', D, I],
    ['mouthLevel', 'Level', 'mouth-trans', '-down', '-up'],
    ['mouthForward', 'Set', 'mouth-trans', '-backward', '-forward', ['back', 'forward']],
    ['upperLipHeight', 'Upper lip height', 'mouth-upperlip-height', D, I],
    ['upperLipVolume', 'Upper lip volume', 'mouth-upperlip-volume', D, I],
    ['upperLipWidth', 'Upper lip width', 'mouth-upperlip-width', D, I],
    ['upperLipMiddle', 'Upper lip centre', 'mouth-upperlip-middle', '-down', '-up'],
    ['upperLipEnds', 'Upper lip ends', 'mouth-upperlip-ext', '-down', '-up'],
    ['cupidsBow', 'Cupid’s bow', 'mouth-cupidsbow', D, I],
    ['cupidsBowWidth', 'Cupid’s bow width', 'mouth-cupidsbow-width', D, I],
    ['lowerLipHeight', 'Lower lip height', 'mouth-lowerlip-height', D, I],
    ['lowerLipVolume', 'Lower lip volume', 'mouth-lowerlip-volume', D, I],
    ['lowerLipWidth', 'Lower lip width', 'mouth-lowerlip-width', D, I],
    ['lowerLipMiddle', 'Lower lip centre', 'mouth-lowerlip-middle', '-down', '-up'],
    ['mouthCorners', 'Corners', 'mouth-angles', '-down', '-up'],
    ['philtrum', 'Philtrum', 'mouth-philtrum-volume', D, I],
    ['smileLines', 'Smile lines', 'mouth-laugh-lines', '-out', '-in'],
  ]),
  ...table('cheeks', 'cheek', [
    ['cheekbones', 'Cheekbones', '?-cheek-bones', D, I],
    ['cheekVolume', 'Volume', '?-cheek-volume', D, I],
    ['cheekInner', 'Inner cheek', '?-cheek-inner', D, I],
    ['cheekLevel', 'Level', '?-cheek-trans', '-down', '-up'],
  ]),
  ...table('chin', 'chin', [
    ['chinWidth', 'Width', 'chin-width', D, I],
    ['chinHeight', 'Height', 'chin-height', D, I],
    ['chinForward', 'Projection', 'chin-prominent', D, I],
    ['underbite', 'Jaw set', 'chin-prognathism', D, I, ['back', 'forward']],
    ['jawAngle', 'Jaw angle', 'chin-bones', D, I],
    ['jawDrop', 'Jaw line', 'chin-jaw-drop', D, I],
    ['chinCleft', 'Cleft', 'chin-cleft', D, I],
    ['chinPoint', 'Pointed', 'chin-triangle', '', ''],
  ]),
  ...table('ears', 'ears', [
    ['earSize', 'Size', '?-ear-scale', D, I],
    ['earHeight', 'Height', '?-ear-scale-vert', D, I],
    ['earOut', 'Stick out', '?-ear-wing', D, I],
    ['earLobe', 'Lobe', '?-ear-lobe', D, I],
    ['earLevel', 'Level', '?-ear-trans', '-down', '-up'],
    ['earTilt', 'Tilt', '?-ear-rot', '-backward', '-forward', ['back', 'forward']],
  ]),
].map((s) => (s.neg === s.pos ? { ...s, neg: undefined } : s))

export const SLIDER: Readonly<Record<string, ShapeSlider>> = Object.fromEntries(SLIDERS.map((s) => [s.id, s]))

/** Target files a slider end needs: one, or a left and right pair. */
export const targetFiles = (path: string): string[] => (path.includes('?') ? [path.replace('?', 'l'), path.replace('?', 'r')] : [path])

/** The 52 face units of the ARKit convention, in the order they are stored. */
export const FACE_UNITS = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight',
  'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft', 'mouthLowerDownLeft',
  'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
  'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight', 'tongueOut',
] as const
export type FaceUnit = (typeof FACE_UNITS)[number]
