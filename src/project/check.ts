/**
 * Reads documents that come from files. A project file can come from anyone, so nothing in it is trusted:
 * every value is rebuilt from plain numbers, short texts and known names, and everything else is left out.
 */
import { newAvatar, type AvatarSpec, type Hex, type OutfitItem } from '@/avatar/spec'
import type { BodyShape, Expression } from '@/body/BodyModel'
import { BONE, BONE_COUNT, type Pose } from '@/body/skeleton'
import { FACE_UNITS, SLIDERS } from '@/body/sliders'
import type { Quat, Vec3 } from '@/core/vec'
import { HAIR_KINDS } from '@/hair/kind'
import { damaged } from './errors'

type Fields = Record<string, unknown>

export const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v)
export const fields = (v: unknown): Fields => (isFields(v) ? v : {})

/** A number inside its range, or the fallback when it is missing or not a number. */
export const number = (v: unknown, low: number, high: number, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : fallback)
export const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

// control characters could confuse lists and file names
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
export const text = (v: unknown, most: number, fallback: string): string => (typeof v === 'string' ? v.replace(CONTROL, ' ').slice(0, most) : fallback)

const NAME = /^[\w:.+ -]{1,80}$/
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
/** Ids of clothes, clips, bones and so on: short and plain. */
export const isName = (v: unknown): v is string => typeof v === 'string' && NAME.test(v) && !FORBIDDEN.has(v)
export const name = (v: unknown, fallback: string): string => (isName(v) ? v : fallback)

const isHex = (v: unknown): v is Hex => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const hex = (v: unknown, fallback: Hex): Hex => (isHex(v) ? v : fallback)
const hexOrNull = (v: unknown, fallback: Hex | null): Hex | null => (v === null ? null : isHex(v) ? v : fallback)

/** Up to `most` entries with plain names whose values the reader accepts. */
function entries<T>(v: unknown, most: number, read: (value: unknown, key: string) => T | undefined): Record<string, T> {
  const out: Record<string, T> = {}
  let n = 0
  for (const [key, value] of Object.entries(fields(v))) {
    if (!isName(key)) continue
    const x = read(value, key)
    if (x === undefined) continue
    if (++n > most) break
    out[key] = x
  }
  return out
}

const amount = (low: number, high: number) => (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : undefined)

export function vector(v: unknown, size: number, limit: number): number[] | null {
  if (!Array.isArray(v) || v.length !== size) return null
  return v.every((x) => typeof x === 'number' && Math.abs(x) <= limit) ? (v as number[]).slice() : null
}

export const vec3 = (v: unknown, limit: number, fallback: Vec3): Vec3 => (vector(v, 3, limit) as Vec3 | null) ?? [...fallback]

/** Where the hips are in a pose made by hand, beside its bones (`HIP` in src/studio/changes.ts). Without it the avatar crouches. */
const HIP = 'hip'
const CONTROLS = new Set(SLIDERS.map((s) => s.id))
const UNITS = new Set<string>(FACE_UNITS)

export function readShape(v: unknown, fallback: BodyShape): BodyShape {
  const from = fields(v)
  const macros = fields(from.macros)
  const plain = fallback.macros
  const share = (key: 'frame' | 'muscle' | 'weight' | 'height' | 'proportions' | 'bust' | 'firmness') => number(macros[key], 0, 1, plain[key])
  const base = vector(macros.base, 3, 1000)
  return {
    macros: {
      frame: share('frame'),
      // every avatar is an adult: 0.5 is 25 years
      age: number(macros.age, 0.5, 1, plain.age),
      muscle: share('muscle'),
      weight: share('weight'),
      height: share('height'),
      proportions: share('proportions'),
      bust: share('bust'),
      firmness: share('firmness'),
      base: base?.every((x) => x >= 0) && base.some((x) => x > 0) ? (base as Vec3) : [...plain.base],
    },
    details: entries(from.details, SLIDERS.length, (value, key) => (CONTROLS.has(key) ? amount(-1, 1)(value) : undefined)),
  }
}

export const readExpression = (v: unknown): Expression => entries(v, FACE_UNITS.length, (value, key) => (UNITS.has(key) ? amount(0, 1)(value) : undefined))

export function readPose(v: unknown): Pose {
  const from = fields(v)
  const hip = vector(from.hip, 3, 100)
  if (!hip || !Array.isArray(from.q) || from.q.length !== BONE_COUNT) throw damaged('The pose is incomplete')
  const q = from.q.map((turn: unknown): Quat => {
    const x = vector(turn, 4, 2)
    const l = x ? Math.hypot(...x) : 0
    if (!x || l < 0.1) throw damaged('A rotation of the pose is not a number')
    // numbers that were already fine stay exactly as they are
    return (Math.abs(l - 1) < 1e-4 ? x : x.map((c) => c / l)) as Quat
  })
  return { hip: hip as Vec3, q }
}

export function readOutfit(v: unknown): OutfitItem[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, 24).flatMap((item: unknown) => {
    const from = fields(item)
    if (!isName(from.garment)) return []
    return [{
      garment: from.garment,
      fabric: isName(from.fabric) ? from.fabric : null,
      colors: entries(from.colors, 24, (value) => (isHex(value) ? value : undefined)),
      ease: number(from.ease, -1, 1, 0),
      adjust: entries(from.adjust, 24, amount(-1, 1)),
    }]
  })
}

/** The document of a project. Missing parts take the values of a new avatar. */
export function readSpec(v: unknown): AvatarSpec {
  if (!isFields(v)) throw damaged('There is no document')
  const start = newAvatar()
  const [skin, eyes, makeup, hair, motion, face, scene] = [v.skin, v.eyes, v.makeup, v.hair, v.motion, v.face, v.scene].map(fields)
  const [lips, shadow, liner, brows, hands] = [makeup.lips, makeup.shadow, makeup.liner, makeup.brows, motion.hands].map(fields)
  const has = (from: Fields, low: number, high: number) => <T extends object>(own: T, key: keyof T & string) => number(from[key], low, high, own[key] as number)
  const [skin1, skin01, eye, two, one, set] = [has(skin, -1, 1), has(skin, 0, 1), has(eyes, 0, 1), has(hair, -1, 1), has(hair, 0, 1), has(scene, 0, 1)]
  const gaze = face.gaze
  return {
    version: 1,
    name: text(v.name, 120, start.name),
    scan: isName(v.scan) ? v.scan : null,
    body: readShape(v.body, start.body),
    likeness: number(v.likeness, 0, 1, start.likeness),
    skin: {
      source: name(skin.source, start.skin.source),
      lightness: skin1(start.skin, 'lightness'),
      warmth: skin1(start.skin, 'warmth'),
      saturation: skin1(start.skin, 'saturation'),
      smooth: skin01(start.skin, 'smooth'),
      shine: skin01(start.skin, 'shine'),
      relief: number(skin.relief, 0, 2, start.skin.relief),
      blush: skin01(start.skin, 'blush'),
      freckles: skin01(start.skin, 'freckles'),
    },
    eyes: { color: hexOrNull(eyes.color, start.eyes.color), brightness: eye(start.eyes, 'brightness'), pupil: eye(start.eyes, 'pupil'), catchlight: eye(start.eyes, 'catchlight') },
    makeup: {
      lips: { color: hex(lips.color, start.makeup.lips.color), amount: number(lips.amount, 0, 1, 0), gloss: number(lips.gloss, 0, 1, start.makeup.lips.gloss) },
      shadow: { color: hex(shadow.color, start.makeup.shadow.color), amount: number(shadow.amount, 0, 1, 0) },
      liner: { color: hex(liner.color, start.makeup.liner.color), amount: number(liner.amount, 0, 1, 0) },
      lashes: number(makeup.lashes, 0, 1, start.makeup.lashes),
      brows: { color: hexOrNull(brows.color, null), amount: number(brows.amount, 0, 1, 0) },
    },
    hair: {
      style: name(hair.style, start.hair.style),
      kind: HAIR_KINDS.find((kind) => kind === hair.kind) ?? 'photo',
      color: hexOrNull(hair.color, start.hair.color),
      tips: hexOrNull(hair.tips, null),
      highlights: one(start.hair, 'highlights'),
      grey: one(start.hair, 'grey'),
      length: two(start.hair, 'length'),
      volume: two(start.hair, 'volume'),
      curl: two(start.hair, 'curl'),
      frizz: two(start.hair, 'frizz'),
      thickness: two(start.hair, 'thickness'),
      shine: two(start.hair, 'shine'),
      physics: flag(hair.physics, start.hair.physics),
      beard: name(hair.beard, start.hair.beard),
      brows: name(hair.brows, start.hair.brows),
    },
    outfit: readOutfit(v.outfit),
    motion: {
      clip: name(motion.clip, start.motion.clip),
      playing: flag(motion.playing, start.motion.playing),
      speed: number(motion.speed, 0, 4, start.motion.speed),
      hands: { l: isName(hands.l) ? hands.l : null, r: isName(hands.r) ? hands.r : null },
      adjust: entries(motion.adjust, BONE_COUNT + 1, (value, key) => (key in BONE || key === HIP ? ((vector(value, 3, 10) as Vec3 | null) ?? undefined) : undefined)),
      breathing: number(motion.breathing, 0, 1, start.motion.breathing),
      physics: flag(motion.physics, start.motion.physics),
    },
    face: {
      expression: readExpression(face.expression),
      photo: number(face.photo, 0, 1, start.face.photo),
      blink: flag(face.blink, start.face.blink),
      gaze: gaze === 'camera' || gaze === 'ahead' || gaze === 'photo' ? gaze : start.face.gaze,
    },
    scene: {
      light: name(scene.light, start.scene.light),
      turn: number(scene.turn, -100, 100, start.scene.turn),
      exposure: number(scene.exposure, -8, 8, start.scene.exposure),
      backdrop: isHex(scene.backdrop) ? scene.backdrop : name(scene.backdrop, start.scene.backdrop),
      depth: set(start.scene, 'depth'),
      grain: set(start.scene, 'grain'),
      vignette: set(start.scene, 'vignette'),
    },
  }
}
